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
    /// `true` chooses the share from the amount of fog, and ignores `omega`.
    #[wasm_bindgen(js_name = autoStrength)]
    pub auto_strength: bool,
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
    /// `true` strengthens lines and shapes at the end.
    pub sharpen: bool,
    /// Longest side, in pixels, of the smaller copy on which the fog is estimated.
    /// Smaller is faster and less precise. 0 estimates at full size.
    #[wasm_bindgen(js_name = estimationSide)]
    pub estimation_side: u32,
    /// For live pictures: longest side of the copy on which details are searched,
    /// which is fast but keeps the noise. 0 takes the time for the best result.
    #[wasm_bindgen(js_name = liveSide)]
    pub live_side: u32,
}

#[wasm_bindgen]
impl FogSettings {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)] // only JavaScript creates this object
    pub fn new() -> Self {
        let defaults = FogParams::default();
        Self {
            omega: defaults.omega,
            auto_strength: defaults.auto_strength,
            min_transmission: defaults.t_min,
            dark_kernel: defaults.dark_kernel as u32,
            guided_radius: defaults.guided_radius as u32,
            clahe_clip: defaults.clahe_clip,
            sharpen: defaults.sharpen,
            estimation_side: defaults.estimation_side as u32,
            live_side: defaults.live_side as u32,
        }
    }
}

impl FogSettings {
    fn params(&self) -> FogParams {
        FogParams {
            omega: self.omega,
            auto_strength: self.auto_strength,
            t_min: self.min_transmission,
            dark_kernel: self.dark_kernel as usize,
            guided_radius: self.guided_radius as usize,
            clahe_clip: self.clahe_clip,
            sharpen: self.sharpen,
            estimation_side: self.estimation_side as usize,
            live_side: self.live_side as usize,
            ..FogParams::default()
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
    let image = RgbaImage::new(&pixels, width as usize, height as usize)?;
    Ok(Clamped(pipeline::remove_fog(image, &settings.params())?))
}

/// Removes fog like `removeFog`, but returns the picture after each step.
#[wasm_bindgen(js_name = explainFog)]
pub fn explain_fog(
    pixels: Clamped<Vec<u8>>,
    width: u32,
    height: u32,
    settings: &FogSettings,
) -> Result<FogSteps, JsError> {
    let image = RgbaImage::new(&pixels, width as usize, height as usize)?;
    Ok(FogSteps(pipeline::explain_fog(image, &settings.params())?))
}

/// The picture after each step, as pixels in the size of the input.
///
/// Every access copies a picture, so read each one once. Call `free()` afterwards.
#[wasm_bindgen]
pub struct FogSteps(pipeline::FogSteps);

#[wasm_bindgen]
impl FogSteps {
    /// Darkest value near each pixel, in grey. Bright = much fog.
    #[wasm_bindgen(getter, js_name = darkChannel)]
    pub fn dark_channel(&self) -> Clamped<Vec<u8>> {
        Clamped(self.0.dark_channel.clone())
    }

    /// Share of the light that passes the fog, in grey, before the guided filter.
    #[wasm_bindgen(getter, js_name = roughTransmission)]
    pub fn rough_transmission(&self) -> Clamped<Vec<u8>> {
        Clamped(self.0.rough_transmission.clone())
    }

    /// The same after the guided filter and the sky protection.
    #[wasm_bindgen(getter)]
    pub fn transmission(&self) -> Clamped<Vec<u8>> {
        Clamped(self.0.transmission.clone())
    }

    /// Without the fog, before contrast and details are raised.
    #[wasm_bindgen(getter)]
    pub fn clear(&self) -> Clamped<Vec<u8>> {
        Clamped(self.0.clear.clone())
    }

    /// The final result, the same as from `removeFog`.
    #[wasm_bindgen(getter)]
    pub fn enhanced(&self) -> Clamped<Vec<u8>> {
        Clamped(self.0.enhanced.clone())
    }

    /// The colour of the fog: red, green and blue, each 0 to 255.
    #[wasm_bindgen(getter)]
    pub fn light(&self) -> Vec<f32> {
        self.0.light.map(|value| value * 255.0).to_vec()
    }

    /// Share of the fog that was removed, 0 to 1.
    #[wasm_bindgen(getter)]
    pub fn strength(&self) -> f32 {
        self.0.strength
    }
}

/// Removes fog from the frames of one video without flicker.
///
/// Like `FogSettings`, it lives in WebAssembly memory: keep one and reuse it.
#[wasm_bindgen]
pub struct VideoFogRemover(pipeline::VideoFogRemover);

#[wasm_bindgen]
impl VideoFogRemover {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)] // only JavaScript creates this object
    pub fn new() -> Self {
        Self(pipeline::VideoFogRemover::default())
    }

    /// Removes fog from the next frame. Takes and returns the same as `removeFog`.
    pub fn process(
        &mut self,
        pixels: Clamped<Vec<u8>>,
        width: u32,
        height: u32,
        settings: &FogSettings,
    ) -> Result<Clamped<Vec<u8>>, JsError> {
        let frame = RgbaImage::new(&pixels, width as usize, height as usize)?;
        Ok(Clamped(self.0.process(frame, &settings.params())?))
    }

    /// Forgets the earlier frames. Call it before another video starts.
    pub fn reset(&mut self) {
        self.0.reset();
    }

    /// Share of the fog removed from the last frame, 0 to 1. `undefined` before the
    /// first frame.
    #[wasm_bindgen(getter)]
    pub fn strength(&self) -> Option<f32> {
        self.0.strength()
    }
}

/// Returns the engine version from Cargo.toml.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
