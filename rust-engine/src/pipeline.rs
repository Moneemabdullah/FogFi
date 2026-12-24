//! Runs all fog-removal steps in order.

use crate::atmospheric_light::atmospheric_light;
use crate::clahe::clahe;
use crate::dark_channel::dark_channel;
use crate::errors::FogError;
use crate::guided_filter::guided_filter;
use crate::image::{Plane, RgbaImage, brightness};
use crate::reconstruction::reconstruct;
use crate::transmission::estimate_transmission;

/// All settings.
///
/// The defaults are gentler than the 0.95 and 0.1 common in the literature. On
/// real photos those turned dense fog blue and noisy.
#[derive(Debug, Clone, PartialEq)]
pub struct FogParams {
    /// Share of the fog to remove, 0 to 1.
    pub omega: f32,
    /// Lowest transmission used, above 0 and at most 1.
    pub t_min: f32,
    /// Width of the dark channel window in pixels. Odd.
    pub dark_kernel: usize,
    /// Reach of the guided filter in pixels, at least 1.
    pub guided_radius: usize,
    /// Smoothing strength of the guided filter, above 0.
    pub guided_epsilon: f32,
    /// `Some(limit)` raises contrast with CLAHE at the end, limit at least 1.
    /// `None` skips CLAHE.
    pub clahe_clip: Option<f32>,
}

impl Default for FogParams {
    fn default() -> Self {
        Self {
            omega: 0.85,
            t_min: 0.25,
            dark_kernel: 15,
            guided_radius: 60,
            guided_epsilon: 0.001,
            clahe_clip: Some(2.0),
        }
    }
}

/// Removes fog from an image and returns RGBA bytes of the same size.
///
/// Each `?` means: if this step failed, stop and return its error.
pub fn remove_fog(image: RgbaImage, params: &FogParams) -> Result<Vec<u8>, FogError> {
    let dark = dark_channel(image, params.dark_kernel)?;
    let light = atmospheric_light(image, &dark)?;
    let raw = estimate_transmission(image, light, params.omega, params.dark_kernel)?;
    let transmission = guided_filter(
        &Plane::from_colors(image, brightness),
        &raw,
        params.guided_radius,
        params.guided_epsilon,
    )?;
    let clear = reconstruct(image, light, &transmission, params.t_min)?;

    match params.clahe_clip {
        Some(limit) => clahe(
            RgbaImage::new(&clear, image.width(), image.height())?,
            limit,
        ),
        None => Ok(clear),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_images::{add_fog, scene, solid};

    const WIDTH: usize = 160;
    const HEIGHT: usize = 120;

    /// Mean squared error: 0 means identical images.
    fn mse(a: &[u8], b: &[u8]) -> f64 {
        let squares = a
            .iter()
            .zip(b)
            .map(|(a, b)| f64::from(a.abs_diff(*b)).powi(2));
        squares.sum::<f64>() / a.len() as f64
    }

    /// Settings suited to the small test image. Without CLAHE, which changes the
    /// contrast on purpose and would hide errors in the fog removal.
    fn small_params() -> FogParams {
        FogParams {
            dark_kernel: 9,
            guided_radius: 16,
            clahe_clip: None,
            ..FogParams::default()
        }
    }

    /// Adds fog that thickens from t = 0.95 at the bottom to `top` at the top,
    /// removes it again, and returns the error before and after.
    fn errors(top: f32) -> (f64, f64) {
        let clear = scene(WIDTH, HEIGHT);
        let foggy = add_fog(&clear, WIDTH, [0.85, 0.87, 0.9], |_, y| {
            top + (0.95 - top) * y as f32 / HEIGHT as f32
        });
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        let result = remove_fog(image, &small_params()).unwrap();
        let (before, after) = (mse(&foggy, &clear), mse(&result, &clear));
        println!("top {top}: MSE {before:.0} -> {after:.0}");
        (before, after)
    }

    #[test]
    fn halves_the_error_when_distant_haze_is_visible() {
        let (before, after) = errors(0.0);
        assert!(after < before * 0.5, "{before:.0} -> {after:.0}");
    }

    /// Harder: no pixel shows only fog, so the fog colour is less accurate.
    #[test]
    fn still_improves_without_visible_haze() {
        for top in [0.15, 0.5] {
            let (before, after) = errors(top);
            assert!(after < before, "top {top}: {before:.0} -> {after:.0}");
        }
    }

    /// The output must depend on the filter's settings. This fails if the raw,
    /// blocky map is used by mistake.
    #[test]
    fn uses_the_guided_filter() {
        let foggy = add_fog(&scene(WIDTH, HEIGHT), WIDTH, [0.9; 3], |x, _| {
            if x < WIDTH / 2 { 0.4 } else { 0.8 }
        });
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        let with_radius = |guided_radius| {
            let params = FogParams {
                guided_radius,
                ..small_params()
            };
            remove_fog(image, &params).unwrap()
        };
        assert_ne!(with_radius(2), with_radius(30));
    }

    #[test]
    fn clahe_runs_last_and_only_if_wanted() {
        let foggy = add_fog(&scene(WIDTH, HEIGHT), WIDTH, [0.9; 3], |_, _| 0.5);
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        let without = remove_fog(image, &small_params()).unwrap();
        let params = FogParams {
            clahe_clip: Some(3.0),
            ..small_params()
        };
        let clear = RgbaImage::new(&without, WIDTH, HEIGHT).unwrap();
        let expected = clahe(clear, 3.0).unwrap();
        assert_ne!(expected, without);
        assert_eq!(remove_fog(image, &params).unwrap(), expected);
    }

    #[test]
    fn omega_zero_changes_almost_nothing() {
        let data = scene(WIDTH, HEIGHT);
        let image = RgbaImage::new(&data, WIDTH, HEIGHT).unwrap();
        let params = FogParams {
            omega: 0.0,
            ..small_params()
        };
        let result = remove_fog(image, &params).unwrap();
        assert!(result.iter().zip(&data).all(|(a, b)| a.abs_diff(*b) <= 1));
    }

    #[test]
    fn works_on_tiny_and_flat_images() {
        for (width, height) in [(1, 1), (2, 3), (40, 1), (1, 40)] {
            for value in [0, 128, 255] {
                let data = solid(width, height, [value; 3]);
                let image = RgbaImage::new(&data, width, height).unwrap();
                let result = remove_fog(image, &FogParams::default()).unwrap();
                assert_eq!(result.len(), data.len());
            }
        }
    }

    #[test]
    fn every_invalid_setting_is_reported() {
        let image = RgbaImage::new(&[0; 4], 1, 1).unwrap();
        let good = FogParams::default();
        let bad = [
            FogParams {
                omega: 2.0,
                ..good.clone()
            },
            FogParams {
                t_min: 0.0,
                ..good.clone()
            },
            FogParams {
                dark_kernel: 4,
                ..good.clone()
            },
            FogParams {
                guided_radius: 0,
                ..good.clone()
            },
            FogParams {
                guided_epsilon: 0.0,
                ..good.clone()
            },
            FogParams {
                clahe_clip: Some(0.5),
                ..good.clone()
            },
        ];
        assert!(remove_fog(image, &good).is_ok());
        for params in bad {
            assert!(remove_fog(image, &params).is_err(), "{params:?}");
        }
    }
}
