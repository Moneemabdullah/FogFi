//! The engine's JavaScript interface. No image processing belongs here: this
//! file only translates between JavaScript and Rust.
//!
//! ```js
//! const settings = new FogSettings();
//! settings.omega = 0.9;
//! const pixels = removeFog(imageData.data, imageData.width, imageData.height, settings);
//! ```

use wasm_bindgen::Clamped;
use wasm_bindgen::prelude::*;

use crate::image::RgbaImage;
use crate::pipeline::{self, FogParams};

/// Settings for `removeFog`. A new object holds the default values.
///
/// The object lives in WebAssembly memory, so keep one and reuse it, or call
/// `free()` when it is no longer needed.
#[wasm_bindgen]
pub struct FogSettings {
    /// Share of the fog to remove, from 0 to 1.
    pub omega: f32,
    /// Lowest transmission used, above 0 and at most 1. Higher means less noise.
    #[wasm_bindgen(js_name = minTransmission)]
    pub min_transmission: f32,
    /// Width of the dark channel window in pixels. Must be odd.
    #[wasm_bindgen(js_name = darkKernel)]
    pub dark_kernel: u32,
    /// Reach of the guided filter in pixels, at least 1.
    #[wasm_bindgen(js_name = guidedRadius)]
    pub guided_radius: u32,
    /// Contrast limit of CLAHE, at least 1. `undefined` turns CLAHE off.
    #[wasm_bindgen(js_name = claheClip)]
    pub clahe_clip: Option<f32>,
}

#[wasm_bindgen]
impl FogSettings {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)] // only JavaScript creates this object
    pub fn new() -> Self {
        let defaults = FogParams::default();
        Self {
            omega: defaults.omega,
            min_transmission: defaults.t_min,
            dark_kernel: defaults.dark_kernel as u32,
            guided_radius: defaults.guided_radius as u32,
            clahe_clip: defaults.clahe_clip,
        }
    }
}

/// Removes fog from the RGBA pixels of a canvas and returns new pixels.
///
/// Throws an `Error` with a readable message if the size or a setting is invalid.
/// `Clamped` makes JavaScript use `Uint8ClampedArray`, the type of a canvas.
#[wasm_bindgen(js_name = removeFog)]
pub fn remove_fog(
    pixels: Clamped<Vec<u8>>,
    width: u32,
    height: u32,
    settings: &FogSettings,
) -> Result<Clamped<Vec<u8>>, JsError> {
    let params = FogParams {
        omega: settings.omega,
        t_min: settings.min_transmission,
        dark_kernel: settings.dark_kernel as usize,
        guided_radius: settings.guided_radius as usize,
        clahe_clip: settings.clahe_clip,
        ..FogParams::default()
    };
    let image = RgbaImage::new(&pixels, width as usize, height as usize)?;
    Ok(Clamped(pipeline::remove_fog(image, &params)?))
}

/// Returns the engine version from Cargo.toml.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
