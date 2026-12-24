//! Dark channel: the darkest value near each pixel.
//!
//! dark(x) = minimum over the window around x of min(R, G, B)
//!
//! Clear outdoor scenes almost always have something dark nearby. Fog adds grey
//! light, so a high dark channel means dense fog.

use crate::errors::FogError;
use crate::image::{Plane, RgbaImage};

/// Computes the dark channel with a square window of `kernel` x `kernel` pixels.
pub fn dark_channel(image: RgbaImage, kernel: usize) -> Result<Plane, FogError> {
    if kernel.is_multiple_of(2) {
        return Err(FogError::InvalidKernel(kernel)); // also covers 0
    }
    let darkest = Plane::from_colors(image, |[r, g, b]| r.min(g).min(b));
    Ok(window_minimum(&darkest, kernel / 2))
}

/// Minimum over a square window reaching `radius` pixels to each side. The
/// minimum of a square is the minimum along rows, then along columns.
pub(crate) fn window_minimum(plane: &Plane, radius: usize) -> Plane {
    let rows = minimum_along_columns(&plane.transposed(), radius).transposed();
    minimum_along_columns(&rows, radius)
}

/// Van Herk's method. The column is cut into blocks as long as the window. Any
/// window is then the end of one block plus the start of the next, and both
/// minimums are already known. The cost does not grow with the window size.
///
/// All columns are handled together, one row after the other. The computer can
/// then compare four neighbours with one instruction.
fn minimum_along_columns(plane: &Plane, radius: usize) -> Plane {
    let width = plane.width;
    let last_row = plane.height - 1;
    // Beyond the column's length a larger radius changes nothing.
    let radius = radius.min(last_row);
    let window = 2 * radius + 1;

    let mut from_start = plane.clone(); // minimum from the start of the block up to y
    let mut to_end = plane.clone(); // minimum from y up to the end of the block
    for y in 1..=last_row {
        if !y.is_multiple_of(window) {
            let (above, row) = from_start.values.split_at_mut(y * width);
            lower_to(row, &above[(y - 1) * width..]);
        }
    }
    for y in (0..last_row).rev() {
        if !(y + 1).is_multiple_of(window) {
            let (row, below) = to_end.values.split_at_mut((y + 1) * width);
            lower_to(&mut row[y * width..], below);
        }
    }

    let mut out = Vec::with_capacity(plane.values.len());
    for y in 0..=last_row {
        let first = y.saturating_sub(radius); // stops at 0 instead of failing
        let last = (y + radius).min(last_row);
        if first / window != last / window {
            let pairs = to_end.row(first).iter().zip(from_start.row(last));
            out.extend(pairs.map(|(&a, &b)| smaller(a, b)));
        } else if first.is_multiple_of(window) {
            // Whole block, or a window cut off by the upper border.
            out.extend_from_slice(from_start.row(last));
        } else {
            // A window cut off by the lower border.
            out.extend_from_slice(to_end.row(first));
        }
    }
    Plane {
        values: out,
        ..*plane
    }
}

/// Replaces every value by the one from `other` if that is smaller.
fn lower_to(row: &mut [f32], other: &[f32]) {
    for (value, &other) in row.iter_mut().zip(other) {
        *value = smaller(*value, other);
    }
}

/// Faster than `f32::min`, which also has to handle NaN ("not a number").
fn smaller(a: f32, b: f32) -> f32 {
    if a < b { a } else { b }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_images::{noise, solid};

    /// Slow version that follows the definition word for word.
    fn brute_force(image: RgbaImage, kernel: usize) -> Vec<f32> {
        let (width, height, r) = (image.width(), image.height(), kernel / 2);
        let mut out = Vec::new();
        for y in 0..height {
            for x in 0..width {
                let mut least = f32::INFINITY;
                for yy in y.saturating_sub(r)..=(y + r).min(height - 1) {
                    for xx in x.saturating_sub(r)..=(x + r).min(width - 1) {
                        for channel in image.color(yy * width + xx) {
                            least = least.min(channel);
                        }
                    }
                }
                out.push(least);
            }
        }
        out
    }

    #[test]
    fn fast_version_equals_brute_force() {
        for (width, height) in [(1, 1), (1, 9), (9, 1), (16, 11), (31, 20), (45, 40)] {
            let data = noise(width, height, 7);
            let image = RgbaImage::new(&data, width, height).unwrap();
            for kernel in [1, 3, 5, 7, 15, 41] {
                assert_eq!(
                    dark_channel(image, kernel).unwrap().values(),
                    brute_force(image, kernel),
                    "{width} x {height}, kernel {kernel}"
                );
            }
        }
    }

    #[test]
    fn one_dark_pixel_darkens_exactly_its_window() {
        let mut data = solid(9, 9, [200, 200, 200]);
        data[(4 * 9 + 4) * 4 + 2] = 0; // blue of the centre pixel
        let image = RgbaImage::new(&data, 9, 9).unwrap();
        let dark = dark_channel(image, 3).unwrap();
        for (i, &value) in dark.values().iter().enumerate() {
            let inside = (3..=5).contains(&(i % 9)) && (3..=5).contains(&(i / 9));
            assert_eq!(value == 0.0, inside, "pixel {i}");
        }
    }

    #[test]
    fn rejects_kernels_without_a_centre() {
        let image = RgbaImage::new(&[0; 4], 1, 1).unwrap();
        for kernel in [0, 2, 14] {
            assert_eq!(
                dark_channel(image, kernel),
                Err(FogError::InvalidKernel(kernel))
            );
        }
    }

    #[test]
    fn huge_kernel_covers_the_whole_image() {
        let data = noise(20, 10, 3);
        let image = RgbaImage::new(&data, 20, 10).unwrap();
        let dark = dark_channel(image, usize::MAX).unwrap();
        assert_eq!(dark.values(), brute_force(image, 99));
    }
}
