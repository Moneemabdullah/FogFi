//! FogFi engine. It knows nothing about React or the web page.
//!
//! Start reading in `pipeline.rs`, which runs all steps in order.

pub mod atmospheric_light;
pub mod clahe;
pub mod dark_channel;
pub mod errors;
pub mod guided_filter;
pub mod image;
pub mod pipeline;
pub mod reconstruction;
pub mod transmission;

#[cfg(test)]
mod test_images;

use wasm_bindgen::prelude::*;

/// Returns the engine version from Cargo.toml.
///
/// `#[wasm_bindgen]` makes the function callable from JavaScript, where it is
/// named `engineVersion`.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_has_three_numbers() {
        let version = engine_version();
        let parts: Vec<&str> = version.split('.').collect();

        assert_eq!(parts.len(), 3);
        assert!(parts.iter().all(|part| part.parse::<u32>().is_ok()));
    }
}
