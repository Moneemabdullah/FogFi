//! CLAHE: Contrast Limited Adaptive Histogram Equalization.
//!
//! Removing fog often leaves a dull image. CLAHE spreads the brightness values
//! out, separately for each part of the image ("adaptive"), and limits how
//! strongly it does so ("contrast limited"), because noise grows with contrast.
//!
//! 1. Divide the image into 8 x 8 tiles.
//! 2. Count how often each brightness occurs in a tile: its histogram.
//! 3. Turn the histogram into a curve: old brightness in, new brightness out.
//! 4. For each pixel, blend the curves of the nearest four tiles. Otherwise the
//!    borders between tiles would be visible.

use std::array;

use crate::errors::FogError;
use crate::image::{Blend, Plane, RgbaImage, brightness, mix, to_byte};

/// Number of tiles in each direction.
const TILES: usize = 8;

/// The new brightness (0 to 255) for each old brightness.
type Curve = [f32; 256];

/// Raises local contrast and returns new RGBA bytes. Alpha stays unchanged.
///
/// `clip_limit` is the contrast limit: 1 changes almost nothing, 2 is moderate.
/// `share` tells how much of the change each pixel gets, 0 to 1.
pub fn clahe(image: RgbaImage, clip_limit: f32, share: &Plane) -> Result<Vec<u8>, FogError> {
    if !(clip_limit >= 1.0 && clip_limit.is_finite()) {
        return Err(FogError::InvalidClipLimit(clip_limit));
    }
    let (width, height) = (image.width(), image.height());
    if (width, height) != (share.width(), share.height()) {
        return Err(FogError::SizeMismatch);
    }
    let levels: Vec<u8> = image
        .colors()
        .map(|color| to_byte(brightness(color) * 255.0))
        .collect();

    // Very small images get fewer tiles, so that every tile has pixels.
    let (tiles_x, tiles_y) = (TILES.min(width), TILES.min(height));
    let mut curves: Vec<Curve> = Vec::with_capacity(tiles_x * tiles_y);
    for tile_y in 0..tiles_y {
        for tile_x in 0..tiles_x {
            let columns = tile_x * width / tiles_x..(tile_x + 1) * width / tiles_x;
            let rows = tile_y * height / tiles_y..(tile_y + 1) * height / tiles_y;
            let mut histogram = [0u32; 256];
            for y in rows {
                for &level in &levels[y * width..][columns.clone()] {
                    histogram[usize::from(level)] += 1;
                }
            }
            curves.push(contrast_curve(&histogram, clip_limit));
        }
    }

    // The same for every row, so it is calculated only once.
    let blends_x: Vec<Blend> = (0..width).map(|x| Blend::new(x, width, tiles_x)).collect();

    let mut out = vec![0; levels.len() * 4];
    // The curves of one row of pixels, already blended between the tiles above
    // and below. Only the blend between left and right is left for each pixel.
    let mut row_curves = vec![[0.0; 256]; tiles_x];
    let mut changes = vec![0.0; width];
    for (y, ((out, pixels), levels)) in out
        .chunks_exact_mut(width * 4)
        .zip(image.rows(0..height))
        .zip(levels.chunks_exact(width))
        .enumerate()
    {
        let down = Blend::new(y, height, tiles_y);
        for (x, curve) in row_curves.iter_mut().enumerate() {
            let above = &curves[down.first * tiles_x + x];
            let below = &curves[down.second * tiles_x + x];
            for level in 0..256 {
                curve[level] = mix(above[level], below[level], down.amount);
            }
        }
        for (((change, &level), across), share) in changes
            .iter_mut()
            .zip(levels)
            .zip(&blends_x)
            .zip(share.row(y))
        {
            let new_level = mix(
                row_curves[across.first][usize::from(level)],
                row_curves[across.second][usize::from(level)],
                across.amount,
            );
            *change = (new_level - f32::from(level)) * share;
        }
        // A loop of its own, because the compiler can turn it into SIMD steps. The
        // table lookups above cannot be done that way.
        for ((out, pixel), &change) in out.as_chunks_mut().0.iter_mut().zip(pixels).zip(&changes) {
            // Adding the same change to red, green and blue preserves the colour.
            let changes = [change, change, change, 0.0]; // alpha stays
            *out = array::from_fn::<u8, 4, _>(|i| to_byte(f32::from(pixel[i]) + changes[i]));
        }
    }
    Ok(out)
}

/// Turns one tile's histogram into its brightness curve.
///
/// The new brightness is the share of pixels that are darker. Common brightness
/// values therefore move apart, which is what raises the contrast.
fn contrast_curve(histogram: &[u32; 256], clip_limit: f32) -> Curve {
    let total = histogram.iter().sum::<u32>() as f32;
    // Tall peaks make a steep curve, which amplifies noise. They are cut off,
    // and what was cut is spread evenly over all values.
    let limit = clip_limit * total / 256.0;
    let clipped = histogram.map(|count| (count as f32).min(limit));
    let spread = (total - clipped.iter().sum::<f32>()) / 256.0;

    let mut curve = [0.0; 256];
    let mut darker = 0.0;
    for (new_level, count) in curve.iter_mut().zip(clipped) {
        let count = count + spread;
        // Counting half of the pixels at this level avoids a shift in brightness.
        *new_level = (darker + count / 2.0) / total * 255.0;
        darker += count;
    }
    curve
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_images::{noise, solid};

    fn enhance(data: &[u8], width: usize, height: usize, clip_limit: f32) -> Vec<u8> {
        let image = RgbaImage::new(data, width, height).unwrap();
        clahe(image, clip_limit, &Plane::from_colors(image, |_| 1.0)).unwrap()
    }

    /// Low contrast: all values lie between 110 and 141.
    fn dull(width: usize, height: usize) -> Vec<u8> {
        let data = noise(width, height, 5);
        data.iter().map(|value| 110 + value / 8).collect()
    }

    /// Standard deviation of the green channel: higher means more contrast.
    fn contrast(data: &[u8]) -> f32 {
        let green: Vec<f32> = data
            .iter()
            .skip(1)
            .step_by(4)
            .map(|&v| f32::from(v))
            .collect();
        let mean = green.iter().sum::<f32>() / green.len() as f32;
        let squares = green.iter().map(|v| (v - mean).powi(2));
        (squares.sum::<f32>() / green.len() as f32).sqrt()
    }

    #[test]
    fn a_higher_limit_gives_more_contrast() {
        let data = dull(64, 64);
        let results = [1.0, 1.5, 2.0, 4.0].map(|limit| contrast(&enhance(&data, 64, 64, limit)));
        assert!(results.is_sorted(), "{results:?}");
        assert!(results[3] > contrast(&data) * 1.3, "{results:?}");
    }

    #[test]
    fn limit_one_changes_almost_nothing() {
        // Every tile (8 x 32 pixels) contains each brightness once.
        let data: Vec<u8> = (0..64 * 256)
            .flat_map(|i| {
                let (x, y) = (i % 64, i / 64);
                let level = ((x % 8) * 32 + y % 32) as u8;
                [level, level, level, 255]
            })
            .collect();
        let result = enhance(&data, 64, 256, 1.0);
        assert!(result.iter().zip(&data).all(|(a, b)| a.abs_diff(*b) <= 1));
    }

    #[test]
    fn colours_and_alpha_are_preserved() {
        let data = dull(48, 40);
        let result = enhance(&data, 48, 40, 2.0);
        assert_ne!(result, data);
        for (new, old) in result
            .as_chunks::<4>()
            .0
            .iter()
            .zip(data.as_chunks::<4>().0)
        {
            // The differences between the channels are what makes the colour.
            let difference = |p: &[u8; 4], a: usize, b: usize| i32::from(p[a]) - i32::from(p[b]);
            assert!((difference(new, 0, 1) - difference(old, 0, 1)).abs() <= 1);
            assert!((difference(new, 2, 1) - difference(old, 2, 1)).abs() <= 1);
            assert_eq!(new[3], old[3]);
        }
    }

    #[test]
    fn tile_borders_are_not_visible() {
        // Dark on the left, bright on the right: neighbouring tiles have very
        // different curves. The original changes by at most 1 per pixel.
        let data: Vec<u8> = (0..256 * 64)
            .flat_map(|i| [(i % 256) as u8, (i % 256) as u8, (i % 256) as u8, 255])
            .collect();
        let result = enhance(&data, 256, 64, 3.0);
        let row: Vec<u8> = result.iter().step_by(4).take(256).copied().collect();
        let largest_jump = row.windows(2).map(|w| w[0].abs_diff(w[1])).max().unwrap();
        assert!(largest_jump <= 4, "jump of {largest_jump}");
    }

    /// "Adaptive" means that every region is improved with its own curve.
    #[test]
    fn dark_and_bright_regions_both_gain_contrast() {
        let (width, height) = (64, 64);
        let mut data = dull(width, height);
        for (i, pixel) in data.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let shift = if i % width < width / 2 { -90 } else { 90 };
            *pixel = pixel.map(|value| value.saturating_add_signed(shift));
        }
        let result = enhance(&data, width, height, 3.0);

        let corner = |image: &[u8], left: usize, top: usize| -> Vec<u8> {
            let rows = (top..top + 16).map(|y| (y * width + left) * 4);
            rows.flat_map(|start| image[start..start + 16 * 4].to_vec())
                .collect()
        };
        for (left, top) in [(0, 0), (48, 0), (0, 48), (48, 48)] {
            let before = contrast(&corner(&data, left, top));
            let after = contrast(&corner(&result, left, top));
            assert!(after > before * 1.2, "{left}, {top}: {before} -> {after}");
        }
    }

    #[test]
    fn overall_brightness_does_not_shift() {
        let result = enhance(&solid(64, 64, [128; 3]), 64, 64, 8.0);
        assert!(result[0].abs_diff(128) <= 1, "{}", result[0]);
    }

    #[test]
    fn plain_and_tiny_images_work() {
        for (width, height) in [(1, 1), (3, 2), (1, 50), (50, 9)] {
            for value in [0, 128, 255] {
                let result = enhance(&solid(width, height, [value; 3]), width, height, 2.0);
                assert_eq!(result.len(), width * height * 4);
                // A plain image must stay plain.
                assert!(result.chunks(4).all(|pixel| pixel == &result[..4]));
            }
        }
    }

    #[test]
    fn rejects_invalid_limits() {
        let image = RgbaImage::new(&[0; 4], 1, 1).unwrap();
        for limit in [0.99, 0.0, -1.0, f32::NAN, f32::INFINITY] {
            assert!(matches!(
                clahe(image, limit, &Plane::from_colors(image, |_| 1.0)),
                Err(FogError::InvalidClipLimit(_))
            ));
        }
    }
}
