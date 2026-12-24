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
    let darkest = Plane {
        values: image.colors().map(|[r, g, b]| r.min(g).min(b)).collect(),
        width: image.width(),
        height: image.height(),
    };
    Ok(window_minimum(&darkest, kernel / 2))
}

/// Minimum over a square window reaching `radius` pixels to each side. The
/// minimum of a square is the minimum along rows, then along columns.
pub(crate) fn window_minimum(plane: &Plane, radius: usize) -> Plane {
    let rows = minimum_along_rows(plane, radius);
    minimum_along_rows(&rows.transposed(), radius).transposed()
}

fn minimum_along_rows(plane: &Plane, radius: usize) -> Plane {
    let mut out = plane.clone();
    // Reused for every row, so memory is not requested again and again.
    let mut from_start = vec![0.0; plane.width];
    let mut to_end = vec![0.0; plane.width];
    for (row, out) in plane
        .values
        .chunks_exact(plane.width)
        .zip(out.values.chunks_exact_mut(plane.width))
    {
        sliding_minimum(row, radius, out, &mut from_start, &mut to_end);
    }
    out
}

/// Van Herk's method. The row is cut into blocks as long as the window. Any
/// window is then the end of one block plus the start of the next, and both
/// minimums are already known. The cost does not grow with the window size.
fn sliding_minimum(
    row: &[f32],
    radius: usize,
    out: &mut [f32],
    from_start: &mut [f32], // minimum from the start of the block up to i
    to_end: &mut [f32],     // minimum from i up to the end of the block
) {
    let last_index = row.len() - 1;
    // Beyond the row's length a larger radius changes nothing.
    let radius = radius.min(last_index);
    let window = 2 * radius + 1;

    from_start.copy_from_slice(row);
    to_end.copy_from_slice(row);
    for i in 1..row.len() {
        if !i.is_multiple_of(window) {
            from_start[i] = from_start[i].min(from_start[i - 1]);
        }
    }
    for i in (0..last_index).rev() {
        if !(i + 1).is_multiple_of(window) {
            to_end[i] = to_end[i].min(to_end[i + 1]);
        }
    }

    for (i, value) in out.iter_mut().enumerate() {
        let first = i.saturating_sub(radius); // stops at 0 instead of failing
        let last = (i + radius).min(last_index);
        *value = if first / window != last / window {
            to_end[first].min(from_start[last])
        } else if first.is_multiple_of(window) {
            // Whole block, or a window cut off by the left border.
            from_start[last]
        } else {
            // A window cut off by the right border.
            to_end[first]
        };
    }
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
