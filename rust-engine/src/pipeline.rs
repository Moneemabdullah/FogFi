//! Runs all fog-removal steps in order.

use crate::atmospheric_light::atmospheric_light;
use crate::clahe::clahe;
use crate::dark_channel::dark_channel;
use crate::detail::sharpen;
use crate::errors::FogError;
use crate::guided_filter::{Coefficients, coefficients};
use crate::image::{Color, Plane, RgbaImage, brightness, mix, scaled};
use crate::reconstruction::reconstruct;
use crate::sky::{SKY_SIDE, ramp, sky_map};
use crate::strength::automatic_strength;
use crate::transmission::{estimate_transmission, fog_density};

/// All settings.
///
/// The defaults are gentler than the 0.95 and 0.1 common in the literature. On
/// real photos those turned dense fog blue and noisy.
#[derive(Debug, Clone, PartialEq)]
pub struct FogParams {
    /// Share of the fog to remove, 0 to 1.
    pub omega: f32,
    /// Chooses the share from the amount of fog instead, and ignores `omega`.
    pub auto_strength: bool,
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
    /// Strengthens lines and shapes at the end, mostly where the fog was dense.
    pub sharpen: bool,
    /// Longest side, in pixels, of the smaller copy on which the fog is estimated.
    /// Smaller is faster and less precise. 0 estimates at full size.
    pub estimation_side: usize,
    /// For live pictures: longest side of the copy on which details are searched,
    /// which is fast but keeps the noise. 0 takes the time for the best result.
    pub live_side: usize,
}

impl Default for FogParams {
    fn default() -> Self {
        Self {
            omega: 0.85,
            auto_strength: false,
            t_min: 0.25,
            dark_kernel: 15,
            guided_radius: 60,
            guided_epsilon: 0.001,
            clahe_clip: Some(2.0),
            sharpen: true,
            estimation_side: 0,
            live_side: 0,
        }
    }
}

/// How far the fog colour and the automatic strength move towards the estimate of each
/// new video frame. Smaller values flicker less, larger ones follow a change of scene
/// faster.
const LIGHT_STEP: f32 = 0.15;

/// Up to this longest side, the windows have the size given in the settings. In a
/// larger image they grow with it, so that a photo looks the same at every size.
const REFERENCE_SIDE: usize = 640;

/// Where less light than this passes the fog, contrast is raised less, and at 0 not
/// at all. Little but noise is left there.
const FULL_CONTRAST: f32 = 0.5;

/// Removes fog from an image and returns RGBA bytes of the same size.
///
/// Each `?` means: if this step failed, stop and return its error.
pub fn remove_fog(image: RgbaImage, params: &FogParams) -> Result<Vec<u8>, FogError> {
    VideoFogRemover::default().process(image, params)
}

/// The picture after each step, as RGBA bytes in the size of the input.
#[derive(Debug, Default)]
pub struct FogSteps {
    /// Grey. Bright = much fog.
    pub dark_channel: Vec<u8>,
    /// Grey, before the guided filter. Bright = much light passes the fog.
    pub rough_transmission: Vec<u8>,
    /// Grey, after the guided filter and the sky protection.
    pub transmission: Vec<u8>,
    /// Without the fog, before contrast and details are raised.
    pub clear: Vec<u8>,
    /// The final result, the same as from `remove_fog`.
    pub enhanced: Vec<u8>,
    /// The colour of the fog.
    pub light: Color,
    /// The share of the fog that was removed.
    pub strength: f32,
}

/// Removes fog like `remove_fog`, but returns the picture after each step.
pub fn explain_fog(image: RgbaImage, params: &FogParams) -> Result<FogSteps, FogError> {
    let mut steps = FogSteps::default();
    let previous = VideoFogRemover::default();
    let estimate = estimate_fog(image, params, &previous, Some(&mut steps))?;
    steps.enhanced = apply(image, params, &estimate, Some(&mut steps))?;
    steps.light = estimate.light;
    steps.strength = estimate.strength;
    Ok(steps)
}

/// Removes fog from the frames of one video.
///
/// The estimated fog colour differs a little from frame to frame, which would be
/// visible as flicker. This object remembers the colour and changes it slowly, and
/// the automatic strength as well.
#[derive(Debug, Default)]
pub struct VideoFogRemover {
    light: Option<Color>,
    strength: Option<f32>,
}

impl VideoFogRemover {
    /// Removes fog from the next frame.
    pub fn process(&mut self, frame: RgbaImage, params: &FogParams) -> Result<Vec<u8>, FogError> {
        let estimate = estimate_fog(frame, params, self, None)?;
        let result = apply(frame, params, &estimate, None)?;
        self.light = Some(estimate.light);
        self.strength = Some(estimate.strength);
        Ok(result)
    }

    /// Forgets the earlier frames. Needed before another video starts.
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    /// The share of the fog removed from the last frame, `None` before the first.
    pub fn strength(&self) -> Option<f32> {
        self.strength
    }
}

/// What the first steps find out about the fog.
struct FogEstimate {
    light: Color,
    strength: f32,
    transmission: Coefficients,
    sky: Coefficients,
}

/// Fog changes slowly across an image, so a smaller copy is enough to estimate it.
/// `steps` receives the maps on the way, if somebody wants to see them.
fn estimate_fog(
    image: RgbaImage,
    params: &FogParams,
    previous: &VideoFogRemover,
    steps: Option<&mut FogSteps>,
) -> Result<FogEstimate, FogError> {
    // Checked here because the scaled values below would always be valid.
    if params.dark_kernel.is_multiple_of(2) {
        return Err(FogError::InvalidKernel(params.dark_kernel));
    }
    if params.guided_radius == 0 {
        return Err(FogError::InvalidRadius);
    }

    let copies = image.shrunk(params.estimation_side);
    let (small, darkest) = match &copies {
        Some(copies) => (copies.average(), copies.darkest()),
        None => (image, image),
    };
    // The windows shrink and grow with the image.
    let scaled = |length| {
        let [new, old] = [small, image].map(|image| image.width().max(image.height()));
        scaled(length, new, old.min(REFERENCE_SIDE))
    };
    let kernel = 2 * scaled(params.dark_kernel / 2) + 1;
    let radius = scaled(params.guided_radius).max(1);

    let dark = dark_channel(darkest, kernel)?;
    let mut light = atmospheric_light(small, &dark)?;
    if let Some(previous) = previous.light {
        for channel in 0..3 {
            light[channel] = mix(previous[channel], light[channel], LIGHT_STEP);
        }
    }
    let guide = Plane::from_colors(small, brightness);
    let sky_copies = small.shrunk(SKY_SIDE);
    let sky = sky_map(sky_copies.as_ref().map_or(small, |c| c.average()), light)?;

    let density = fog_density(darkest, light, kernel)?;
    let mut strength = params.omega;
    if params.auto_strength {
        strength = automatic_strength(small, light, &density, &sky.apply(&guide));
        if let Some(previous) = previous.strength {
            strength = mix(previous, strength, LIGHT_STEP);
        }
    }
    let raw = estimate_transmission(density, strength)?;
    if let Some(steps) = steps {
        let (width, height) = (image.width(), image.height());
        steps.dark_channel = dark.to_grey(width, height);
        steps.rough_transmission = raw.to_grey(width, height);
    }
    let transmission = coefficients(&guide, &raw, radius, params.guided_epsilon)?;
    Ok(FogEstimate {
        light,
        strength,
        transmission,
        sky,
    })
}

/// Removes the estimated fog at full size.
fn apply(
    image: RgbaImage,
    params: &FogParams,
    estimate: &FogEstimate,
    steps: Option<&mut FogSteps>,
) -> Result<Vec<u8>, FogError> {
    let guide = Plane::from_colors(image, brightness);
    let mut transmission = estimate.transmission.apply(&guide);
    let mut sky = estimate.sky.apply(&guide);
    drop(guide);
    // Afterwards `sky` holds the share of the contrast to add.
    for (t, sky) in transmission.values.iter_mut().zip(&mut sky.values) {
        let protection = sky.clamp(0.0, 1.0);
        *sky = (1.0 - protection) * ramp(*t, [0.0, FULL_CONTRAST]);
        *t = mix(*t, 1.0, protection);
    }
    let fog = Plane {
        values: transmission
            .values
            .iter()
            .map(|t| (1.0 - t).clamp(0.0, 1.0))
            .collect(),
        ..transmission
    };
    let contrast = sky;
    let clear = reconstruct(image, estimate.light, &transmission, params.t_min)?;
    if let Some(steps) = steps {
        steps.transmission = transmission.to_grey(image.width(), image.height());
        steps.clear = clear.clone();
    }

    let (width, height) = (image.width(), image.height());
    let mut result = match params.clahe_clip {
        Some(limit) => clahe(RgbaImage::new(&clear, width, height)?, limit, &contrast)?,
        None => clear,
    };
    // Frees memory before the next step needs some.
    drop((contrast, transmission));
    if params.sharpen {
        sharpen(&mut result, width, height, &fog, params.live_side)?;
    }
    Ok(result)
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

    /// Not quite half: the blue blocks behind nearly solid fog look exactly like a
    /// pale blue sky, so they are protected.
    #[test]
    fn nearly_halves_the_error_when_distant_haze_is_visible() {
        let (before, after) = errors(0.0);
        assert!(after < before * 0.55, "{before:.0} -> {after:.0}");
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
        let everywhere = Plane::from_colors(clear, |_| 1.0);
        let strongest = clahe(clear, 3.0, &everywhere).unwrap();
        let result = remove_fog(image, &params).unwrap();
        assert_ne!(result, without);
        // Dense fog gets less contrast than the rest, and its details are raised after.
        assert_ne!(result, strongest);
    }

    /// Smooth sky over a detailed, foggy scene with a clear foreground. The sky gets darker towards the top,
    /// which the dark channel alone would turn nearly black.
    fn landscape(width: usize, height: usize) -> Vec<u8> {
        let detail = width / 64;
        let pixel = |i: usize| {
            let (x, y) = (i % width, i / width);
            if y < height / 2 {
                let level = 170 + (90 * y / height) as u8;
                return [level, level, level, 255];
            }
            let clear = [[200, 60, 5], [10, 130, 40]][(x / detail + y / detail) % 2];
            if y >= height * 9 / 10 {
                return [clear[0] / 2, clear[1] / 2, clear[2] / 2, 255];
            }
            let [r, g, b] = clear.map(|value: u8| value / 2 + 107);
            [r, g, b, 255]
        };
        (0..width * height).flat_map(pixel).collect()
    }

    #[test]
    fn sky_keeps_its_brightness_while_the_land_gets_clearer() {
        let (width, height) = (320, 240);
        let foggy = landscape(width, height);
        let image = RgbaImage::new(&foggy, width, height).unwrap();
        for estimation_side in [0, 192] {
            let params = FogParams {
                estimation_side,
                ..FogParams::default()
            };
            let result = remove_fog(image, &params).unwrap();
            // Not the rows directly above the land, where the two are blended.
            let sky = width * 4 * (height / 2 - 40);
            let change = mse(&result[..sky], &foggy[..sky]);
            assert!(change < 9.0, "sky changed: {change}");
            let land = width * 4 * (height / 2 + 10);
            let change = mse(&result[land..], &foggy[land..]);
            assert!(change > 400.0, "fog is still there: {change}");
        }
    }

    /// The average colour of the land must not depend on the size of the photo.
    #[test]
    fn a_larger_photo_gives_the_same_result() {
        let land = |width: usize, height: usize| {
            let foggy = landscape(width, height);
            let image = RgbaImage::new(&foggy, width, height).unwrap();
            let params = FogParams {
                dark_kernel: 41,
                estimation_side: 320,
                ..FogParams::default()
            };
            let result = remove_fog(image, &params).unwrap();
            let land = &result[width * height * 2..];
            land.iter().map(|&v| f32::from(v)).sum::<f32>() / land.len() as f32
        };
        let (small, large) = (land(640, 480), land(1920, 1440));
        assert!((small - large).abs() < 2.0, "{small} and {large}");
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
                for estimation_side in [0, 1, 2, 3, 39, 40, usize::MAX] {
                    let params = FogParams {
                        estimation_side,
                        ..FogParams::default()
                    };
                    let result = remove_fog(image, &params).unwrap();
                    assert_eq!(result.len(), data.len());
                }
            }
        }
    }

    /// Fog that is thickest at the top.
    fn foggy_scene() -> Vec<u8> {
        add_fog(&scene(WIDTH, HEIGHT), WIDTH, [0.85, 0.87, 0.9], |_, y| {
            0.95 * y as f32 / HEIGHT as f32
        })
    }

    #[test]
    fn estimating_on_a_smaller_copy_gives_nearly_the_same_result() {
        let foggy = foggy_scene();
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        let with_side = |estimation_side| {
            let params = FogParams {
                estimation_side,
                ..small_params()
            };
            remove_fog(image, &params).unwrap()
        };
        let full = with_side(0);
        let change = mse(&full, &foggy);
        for (side, limit) in [(120, 0.002), (80, 0.01), (40, 0.02)] {
            let difference = mse(&with_side(side), &full);
            println!("side {side}: {difference:.1} of {change:.1}");
            assert!(difference > 0.0, "side {side} was ignored");
            assert!(difference < change * limit, "side {side}: {difference:.1}");
        }
        // Not smaller than the image, so there is nothing to shrink.
        assert_eq!(with_side(WIDTH), full);
    }

    /// Single dark pixels tell the dark channel that there is little fog. They must
    /// not get lost in the smaller copy.
    #[test]
    fn a_smaller_copy_keeps_small_dark_spots() {
        let mut data = solid(WIDTH, HEIGHT, [200; 3]);
        for (i, pixel) in data.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            if (i % WIDTH).is_multiple_of(6) && (i / WIDTH).is_multiple_of(6) {
                *pixel = [40, 40, 40, 255];
            }
        }
        let image = RgbaImage::new(&data, WIDTH, HEIGHT).unwrap();
        let mean = |estimation_side| {
            let params = FogParams {
                estimation_side,
                ..small_params()
            };
            let result = remove_fog(image, &params).unwrap();
            result.iter().map(|&v| f32::from(v)).sum::<f32>() / result.len() as f32
        };
        let (full, small) = (mean(0), mean(WIDTH / 4));
        assert!((full - small).abs() < 3.0, "{full} and {small}");
    }

    #[test]
    fn the_smallest_windows_work_on_a_smaller_copy() {
        let foggy = foggy_scene();
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        let params = FogParams {
            dark_kernel: 1,
            guided_radius: 1,
            estimation_side: 20,
            ..small_params()
        };
        assert_eq!(remove_fog(image, &params).unwrap().len(), foggy.len());
    }

    fn solid_frame(remover: &mut VideoFogRemover, value: u8) -> f32 {
        let data = solid(30, 20, [value; 3]);
        let frame = RgbaImage::new(&data, 30, 20).unwrap();
        remover.process(frame, &small_params()).unwrap();
        remover.light.unwrap()[0]
    }

    #[test]
    fn video_moves_the_fog_colour_slowly_until_reset() {
        let (bright, dim) = (230.0 / 255.0, 130.0 / 255.0);
        let mut remover = VideoFogRemover::default();
        let first = solid_frame(&mut remover, 230);
        assert!((first - bright).abs() < 1e-5, "{first}");

        let second = solid_frame(&mut remover, 130);
        let expected = bright + (dim - bright) * LIGHT_STEP;
        assert!((second - expected).abs() < 1e-5, "{second}");

        // It must still arrive at the new colour.
        for _ in 0..60 {
            solid_frame(&mut remover, 130);
        }
        let last = remover.light.unwrap()[0];
        assert!((last - dim).abs() < 1e-3, "{last}");

        remover.reset();
        let after_reset = solid_frame(&mut remover, 230);
        assert!((after_reset - bright).abs() < 1e-5, "{after_reset}");
    }

    #[test]
    fn the_first_video_frame_equals_a_single_image() {
        let foggy = foggy_scene();
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        let single = remove_fog(image, &small_params()).unwrap();
        let mut remover = VideoFogRemover::default();
        assert_eq!(remover.process(image, &small_params()).unwrap(), single);

        // After another scene the result differs, and a reset makes it equal again.
        solid_frame(&mut remover, 90);
        assert_ne!(remover.process(image, &small_params()).unwrap(), single);
        remover.reset();
        assert_eq!(remover.process(image, &small_params()).unwrap(), single);
    }

    #[test]
    fn a_failed_frame_does_not_change_the_fog_colour() {
        let mut remover = VideoFogRemover::default();
        let before = solid_frame(&mut remover, 230);
        let data = solid(30, 20, [90; 3]);
        let frame = RgbaImage::new(&data, 30, 20).unwrap();
        let bad = FogParams {
            t_min: 0.0, // only noticed in the last step
            ..small_params()
        };
        assert!(remover.process(frame, &bad).is_err());
        assert_eq!(remover.light.unwrap()[0], before);
    }

    fn automatic() -> FogParams {
        FogParams {
            auto_strength: true,
            ..small_params()
        }
    }

    #[test]
    fn the_automatic_strength_changes_slowly_until_reset() {
        let (foggy, clear) = (foggy_scene(), scene(WIDTH, HEIGHT));
        let [foggy, clear] =
            [&foggy, &clear].map(|data| RgbaImage::new(data, WIDTH, HEIGHT).unwrap());
        let strength = |remover: &mut VideoFogRemover, image| {
            remover.process(image, &automatic()).unwrap();
            remover.strength().unwrap()
        };
        let alone = strength(&mut VideoFogRemover::default(), clear);

        let mut remover = VideoFogRemover::default();
        assert_eq!(remover.strength(), None);
        let first = strength(&mut remover, foggy);
        assert!(first > alone + 0.3, "foggy {first}, clear {alone}");
        // The slowly changing fog colour has an influence too, so only a range.
        let second = strength(&mut remover, clear);
        let step = (first - second) / (first - alone);
        assert!(step > 0.0 && step < 2.0 * LIGHT_STEP, "step {step}");

        let bad = FogParams {
            t_min: 0.0, // only noticed in the last step
            ..automatic()
        };
        assert!(remover.process(foggy, &bad).is_err());
        assert_eq!(remover.strength(), Some(second));

        remover.reset();
        assert_eq!(remover.strength(), None);
        assert_eq!(strength(&mut remover, clear), alone);
    }

    #[test]
    fn omega_counts_only_if_the_strength_is_not_automatic() {
        let foggy = foggy_scene();
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        let with = |omega, auto_strength| {
            let params = FogParams {
                omega,
                auto_strength,
                ..small_params()
            };
            remove_fog(image, &params)
        };
        let result = with(0.85, true).unwrap();
        assert!(with(f32::NAN, true).unwrap() == result);
        assert_eq!(with(2.0, false), Err(FogError::InvalidOmega(2.0)));
        // The same as setting the chosen strength by hand.
        let strength = explain_fog(image, &automatic()).unwrap().strength;
        assert!(with(strength, false).unwrap() == result);
    }

    #[test]
    fn the_explanation_ends_with_the_normal_result() {
        let foggy = foggy_scene();
        let image = RgbaImage::new(&foggy, WIDTH, HEIGHT).unwrap();
        for (clahe_clip, sharpen, estimation_side) in [
            (None, false, 0),
            (None, true, 0),
            (Some(2.0), false, 0),
            (Some(2.0), true, 40),
        ] {
            let params = FogParams {
                clahe_clip,
                sharpen,
                estimation_side,
                ..small_params()
            };
            let steps = explain_fog(image, &params).unwrap();
            assert!(steps.enhanced == remove_fog(image, &params).unwrap());
            let no_effects = clahe_clip.is_none() && !sharpen;
            assert_eq!(steps.clear == steps.enhanced, no_effects);
            assert_eq!(steps.strength, params.omega);
            for map in [
                &steps.dark_channel,
                &steps.rough_transmission,
                &steps.transmission,
            ] {
                assert_eq!(map.len(), foggy.len());
            }
            assert!(steps.rough_transmission != steps.transmission);
        }
    }

    #[test]
    fn every_invalid_setting_is_reported() {
        let data = solid(40, 30, [90; 3]);
        let image = RgbaImage::new(&data, 40, 30).unwrap();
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
            // Scaling the windows for a smaller copy must not hide a wrong value.
            for estimation_side in [0, 10] {
                let params = FogParams {
                    estimation_side,
                    ..params.clone()
                };
                assert!(remove_fog(image, &params).is_err(), "{params:?}");
                assert!(explain_fog(image, &params).is_err(), "{params:?}");
            }
        }
    }
}
