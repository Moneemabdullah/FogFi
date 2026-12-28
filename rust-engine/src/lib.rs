//! FogFi engine. It knows nothing about React or the web page.
//!
//! Start reading in `pipeline.rs`, which runs all steps in order. `wasm.rs` makes
//! the engine callable from JavaScript.

pub mod atmospheric_light;
pub mod clahe;
pub mod dark_channel;
mod detail;
pub mod errors;
pub mod guided_filter;
pub mod image;
pub mod pipeline;
pub mod reconstruction;
mod sky;
mod strength;
pub mod transmission;
pub mod wasm;

#[cfg(test)]
mod test_images;
