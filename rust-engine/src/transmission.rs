//! Transmission: how much light from the scene survives the fog.
//! 1 = no fog, 0 = nothing but fog.
//!
//! t(x) = 1 - omega * dark(I / A)(x)

use crate::dark_channel::window_minimum;
use crate::errors::FogError;
use crate::image::{Color, Plane, RgbaImage};

/// Estimates how much fog there is: the dark channel compared with the fog colour.
/// 0 = none, 1 = nothing but fog. Pixels brighter than the fog give more than 1.
pub fn fog_density(image: RgbaImage, light: Color, kernel: usize) -> Result<Plane, FogError> {
    if !light.iter().all(|&a| a > 0.0 && a <= 1.0) {
        return Err(FogError::InvalidLight(light));
    }
    if kernel.is_multiple_of(2) {
        return Err(FogError::InvalidKernel(kernel));
    }

    // Dividing by A turns the fog colour into white, so coloured fog is measured
    // correctly too.
    let darkest = Plane::from_colors(image, |[r, g, b]| {
        (r / light[0]).min(g / light[1]).min(b / light[2])
    });
    Ok(window_minimum(&darkest, kernel / 2))
}

/// Turns the fog density into the raw transmission map. It looks blocky, so
/// `guided_filter` must refine it before use.
///
/// `omega` is the share of the fog to remove. A value below 1 leaves a little
/// fog, because distant objects look unnatural without any.
pub fn estimate_transmission(density: Plane, omega: f32) -> Result<Plane, FogError> {
    // `contains` is false for NaN ("not a number"), so NaN is rejected as well.
    if !(0.0..=1.0).contains(&omega) {
        return Err(FogError::InvalidOmega(omega));
    }
    let mut map = density;
    for value in &mut map.values {
        // Pixels brighter than the fog would give a value below 0.
        *value = (1.0 - omega * *value).clamp(0.0, 1.0);
    }
    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atmospheric_light::atmospheric_light;
    use crate::dark_channel::dark_channel;
    use crate::test_images::{add_fog, scene, solid};

    fn transmission(
        image: RgbaImage,
        light: Color,
        omega: f32,
        kernel: usize,
    ) -> Result<Plane, FogError> {
        estimate_transmission(fog_density(image, light, kernel)?, omega)
    }

    #[test]
    fn known_values() {
        // (pixel, light, omega, expected transmission)
        let cases = [
            ([0, 0, 0], [0.8; 3], 0.95, 1.0),             // black: no fog
            ([204, 204, 204], [0.8; 3], 0.95, 0.05),      // fog colour: only fog
            ([102, 102, 102], [0.8; 3], 1.0, 0.5),        // half as bright as fog
            ([255, 255, 255], [0.8; 3], 1.0, 0.0),        // brighter than fog
            ([204, 204, 204], [0.8; 3], 0.0, 1.0),        // remove nothing
            ([102, 153, 204], [0.4, 0.6, 0.8], 1.0, 0.0), // coloured fog
        ];
        for (pixel, light, omega, expected) in cases {
            let data = solid(5, 5, pixel);
            let image = RgbaImage::new(&data, 5, 5).unwrap();
            let map = transmission(image, light, omega, 3).unwrap();
            for &t in map.values() {
                assert!((t - expected).abs() < 1e-5, "{pixel:?}: {t}");
            }
        }
    }

    #[test]
    fn recovers_uniform_fog() {
        const LIGHT: Color = [0.85, 0.87, 0.9];
        let clear = scene(120, 90);
        for true_t in [0.2, 0.5, 0.8] {
            let foggy = add_fog(&clear, 120, LIGHT, |_, _| true_t);
            let image = RgbaImage::new(&foggy, 120, 90).unwrap();
            let map = transmission(image, LIGHT, 1.0, 15).unwrap();
            for &t in map.values() {
                // The scene's dark pixels are not perfectly black.
                assert!((t - true_t).abs() < 0.04, "true {true_t}, found {t}");
            }
        }
    }

    /// All three steps together, on fog that gets denser towards the top.
    #[test]
    fn full_estimate_follows_fog_density() {
        let (width, height) = (160, 120);
        let light = [0.85, 0.87, 0.9];
        let true_t = |_x: usize, y: usize| 0.05 + 0.85 * y as f32 / height as f32;
        let foggy = add_fog(&scene(width, height), width, light, true_t);
        let image = RgbaImage::new(&foggy, width, height).unwrap();

        let dark = dark_channel(image, 9).unwrap();
        let found_light = atmospheric_light(image, &dark).unwrap();
        let map = transmission(image, found_light, 1.0, 9).unwrap();

        for channel in 0..3 {
            assert!(
                (found_light[channel] - light[channel]).abs() < 0.08,
                "light {found_light:?}"
            );
        }
        let error = map
            .values()
            .iter()
            .enumerate()
            .map(|(i, t)| (t - true_t(i % width, i / width)).abs())
            .sum::<f32>()
            / map.values().len() as f32;
        assert!(error < 0.08, "mean error {error}");
    }

    #[test]
    fn rejects_invalid_settings() {
        let image = RgbaImage::new(&[0; 4], 1, 1).unwrap();
        let estimate = |light, omega, kernel| transmission(image, light, omega, kernel);

        for omega in [-0.01, 1.01, f32::NAN] {
            assert!(matches!(
                estimate([0.8; 3], omega, 3),
                Err(FogError::InvalidOmega(_))
            ));
        }
        for bad in [0.0, -1.0, 1.1, f32::NAN] {
            assert!(matches!(
                estimate([0.8, bad, 0.8], 0.95, 3),
                Err(FogError::InvalidLight(_))
            ));
        }
        assert_eq!(estimate([0.8; 3], 0.95, 4), Err(FogError::InvalidKernel(4)));
    }
}
