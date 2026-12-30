//! Detail: makes faint shapes in the fog easier to see.
//!
//! Fog removal amplifies everything the fog had weakened: the outline of a car, but
//! also camera noise and the squares of JPEG files. Three guided filters tell them
//! apart. The first removes only the weakest differences, which are mostly noise. The
//! second removes shapes as well, and the third only the fine lines. What the second
//! and the third lose compared with the first is added, so shapes and lines get
//! stronger.

use crate::errors::FogError;
use crate::guided_filter::{Coefficients, coefficients, without_noise};
use crate::image::{Plane, RgbaImage, brightness, scaled, to_byte};

/// Reach of the filters in pixels, for an image with `REFERENCE_SIDE`.
const NOISE_RADIUS: usize = 4;
const SHAPE_RADIUS: usize = 24;
const FINE_RADIUS: usize = 2;

/// What counts as an edge that must stay. Higher values smooth more. A higher value
/// for noise also removes the texture of trees and roads, which then look smeared.
const NOISE_EPSILON: f32 = 0.0007;
const SHAPE_EPSILON: f32 = 0.02;
const FINE_EPSILON: f32 = 0.02;

/// How much of the shapes is added where the fog was densest. Less for live
/// pictures, whose noise is not removed.
const GAIN: f32 = 1.5;
const LIVE_GAIN: f32 = 1.5;

/// The same for the fine lines. Live pictures do without, to save time.
const FINE_GAIN: f32 = 1.5;

/// Longest side of the image for which the reach is given.
const REFERENCE_SIDE: usize = 640;

/// Larger photos are examined on a copy of this size, which saves time and memory.
const LONGEST: usize = 1280;

/// Changes RGBA bytes. `strength` tells how much each pixel gets, 0 to 1.
///
/// With a `live_side` other than 0, the shapes are searched on a smaller copy with
/// this longest side and the noise stays, which is several times faster.
pub(crate) fn sharpen(
    data: &mut [u8],
    width: usize,
    height: usize,
    strength: &Plane,
    live_side: usize,
) -> Result<(), FogError> {
    let image = RgbaImage::new(data, width, height)?;
    let level = Plane::from_colors(image, brightness);
    let side = width.max(height);
    let copies = image.shrunk(if live_side == 0 { LONGEST } else { live_side });
    let small = copies.as_ref().map_or(image, |copies| copies.average());
    let guide = Plane::from_colors(small, brightness);
    let new_side = guide.width().max(guide.height());
    let reach = |radius| scaled(radius, new_side, side.min(REFERENCE_SIDE)).max(1);
    let flat = coefficients(&guide, &guide, reach(SHAPE_RADIUS), SHAPE_EPSILON)?;
    // Both cases add GAIN * (start - flat) to the start, as one filter. The first also
    // adds FINE_GAIN * (start - soft).
    let new_level = if live_side == 0 {
        let soft = coefficients(&guide, &guide, reach(FINE_RADIUS), FINE_EPSILON)?;
        without_noise(&guide, reach(NOISE_RADIUS), NOISE_EPSILON)?
            .combined(1.0 + GAIN + FINE_GAIN, &flat, -GAIN)
            .combined(1.0, &soft, -FINE_GAIN)
    } else {
        Coefficients::unchanged(&guide).combined(1.0 + LIVE_GAIN, &flat, -LIVE_GAIN)
    }
    .apply(&level);
    let pixels = data.as_chunks_mut::<4>().0.iter_mut();
    for (((pixel, &old), &new), &strength) in pixels
        .zip(level.values())
        .zip(new_level.values())
        .zip(strength.values())
    {
        // Bright pixels have little room left. This keeps headlights from growing.
        let room = if new > old { 1.0 - old } else { 1.0 };
        let change = (new - old) * room * strength * 255.0;
        let changes = [change, change, change, 0.0]; // alpha stays
        *pixel = std::array::from_fn(|i| to_byte(f32::from(pixel[i]) + changes[i]));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_images::noise;

    const SIDE: usize = 128;

    /// Grey pixels given by `level`, sharpened with the same strength everywhere.
    fn sharpened(level: impl Fn(usize, usize) -> u8, strength: f32, live_side: usize) -> Vec<u8> {
        let mut data: Vec<u8> = (0..SIDE * SIDE)
            .flat_map(|i| {
                let value = level(i % SIDE, i / SIDE);
                [value, value, value, 255]
            })
            .collect();
        let image = RgbaImage::new(&data, SIDE, SIDE).unwrap();
        let strength = Plane::from_colors(image, |_| strength);
        sharpen(&mut data, SIDE, SIDE, &strength, live_side).unwrap();
        data.iter().step_by(4).copied().collect()
    }

    /// A faint square, like a car in dense fog.
    fn square(x: usize, y: usize) -> u8 {
        if (48..80).contains(&x) && (48..80).contains(&y) {
            90
        } else {
            110
        }
    }

    #[test]
    fn faint_shapes_stand_out_more() {
        for live_side in [0, SIDE / 2] {
            let result = sharpened(square, 1.0, live_side);
            let at = |x: usize| i32::from(result[64 * SIDE + x]);
            let difference = at(40) - at(52);
            assert!(
                difference > 30,
                "20 levels became {difference}, {live_side}"
            );
        }
    }

    #[test]
    fn fine_noise_becomes_weaker() {
        let grain = noise(SIDE, SIDE, 1);
        let level = |x: usize, y: usize| 98 + grain[(y * SIDE + x) * 4] % 5;
        let spread = |values: &[u8]| {
            let mean = values.iter().map(|&v| f64::from(v)).sum::<f64>() / values.len() as f64;
            values
                .iter()
                .map(|&v| (f64::from(v) - mean).powi(2))
                .sum::<f64>()
        };
        let before: Vec<u8> = (0..SIDE * SIDE)
            .map(|i| level(i % SIDE, i / SIDE))
            .collect();
        assert!(spread(&sharpened(level, 1.0, 0)) < spread(&before) / 2.0);
    }

    #[test]
    fn fine_texture_becomes_sharper() {
        // Thin stripes, weak like the bark of a tree in fog.
        let stripes = |x: usize, _: usize| if x % 4 < 2 { 100 } else { 112 };
        let result = sharpened(stripes, 1.0, 0);
        let at = |x: usize| i32::from(result[64 * SIDE + x]);
        let difference = (at(66) + at(67) - at(64) - at(65)) / 2;
        assert!(difference >= 15, "12 levels became {difference}");
    }

    #[test]
    fn strength_zero_changes_nothing() {
        let before: Vec<u8> = (0..SIDE * SIDE)
            .map(|i| square(i % SIDE, i / SIDE))
            .collect();
        assert!(sharpened(square, 0.0, 0) == before);
    }
}
