//! The two image types the algorithms work with.

use crate::errors::FogError;

/// Red, green and blue, each from 0 to 1.
pub type Color = [f32; 3];

/// A borrowed image from a browser canvas: rows from top to bottom, 4 bytes per
/// pixel (red, green, blue, alpha). The engine ignores alpha (transparency).
///
/// `&'a [u8]` is a slice: a view of bytes that belong to someone else, so
/// creating an `RgbaImage` copies no pixels. The lifetime `'a` lets the compiler
/// check that the view is never used after those bytes are gone.
#[derive(Debug, Clone, Copy)]
pub struct RgbaImage<'a> {
    data: &'a [u8],
    width: usize,
    height: usize,
}

impl<'a> RgbaImage<'a> {
    /// The only way to create an image, so every `RgbaImage` has a valid size.
    pub fn new(data: &'a [u8], width: usize, height: usize) -> Result<Self, FogError> {
        // checked_mul returns None if the result is too large for a usize,
        // which has only 32 bits in WebAssembly.
        let expected = width
            .checked_mul(height)
            .and_then(|pixels| pixels.checked_mul(4))
            .filter(|&bytes| bytes > 0)
            .ok_or(FogError::InvalidDimensions { width, height })?;
        if data.len() != expected {
            return Err(FogError::WrongBufferLength {
                expected,
                actual: data.len(),
            });
        }
        Ok(Self {
            data,
            width,
            height,
        })
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    /// The colour of pixel number `index`, counted row by row.
    pub fn color(&self, index: usize) -> Color {
        to_color(&self.pixels()[index])
    }

    /// All colours, row by row.
    pub fn colors(&self) -> impl Iterator<Item = Color> + 'a {
        self.pixels().iter().map(to_color)
    }

    /// Groups the bytes into pixels. `new` made sure that none are left over.
    pub(crate) fn pixels(&self) -> &'a [[u8; 4]] {
        self.data.as_chunks().0
    }
}

pub(crate) fn to_color(&[r, g, b, _alpha]: &[u8; 4]) -> Color {
    [r, g, b].map(|byte| f32::from(byte) / 255.0)
}

/// Brightness as the eye sees it: green counts most, blue least.
pub(crate) fn brightness([r, g, b]: Color) -> f32 {
    0.299 * r + 0.587 * g + 0.114 * b
}

/// A map with one number per pixel, such as the dark channel. It owns its values.
#[derive(Debug, Clone, PartialEq)]
pub struct Plane {
    pub(crate) values: Vec<f32>,
    pub(crate) width: usize,
    pub(crate) height: usize,
}

impl Plane {
    /// Builds a map by calculating one number from each pixel's colour.
    pub(crate) fn from_colors(image: RgbaImage, f: impl Fn(Color) -> f32) -> Plane {
        Plane {
            values: image.colors().map(f).collect(),
            width: image.width,
            height: image.height,
        }
    }

    pub fn values(&self) -> &[f32] {
        &self.values
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    /// Swaps rows and columns, so that code written for rows can handle columns.
    pub(crate) fn transposed(&self) -> Plane {
        // Small blocks keep the data in the CPU's fast cache memory.
        const BLOCK: usize = 32;
        let (width, height) = (self.width, self.height);
        let mut values = vec![0.0; self.values.len()];
        for block_y in (0..height).step_by(BLOCK) {
            for block_x in (0..width).step_by(BLOCK) {
                for y in block_y..(block_y + BLOCK).min(height) {
                    for x in block_x..(block_x + BLOCK).min(width) {
                        values[x * height + y] = self.values[y * width + x];
                    }
                }
            }
        }
        Plane {
            values,
            width: height,
            height: width,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_and_oversized_images() {
        for (width, height) in [(0, 4), (4, 0), (usize::MAX, 2), (usize::MAX / 2, 1)] {
            assert_eq!(
                RgbaImage::new(&[], width, height).unwrap_err(),
                FogError::InvalidDimensions { width, height }
            );
        }
    }

    #[test]
    fn rejects_wrong_number_of_bytes() {
        // 12 bytes would be 2 x 2 pixels without alpha: a likely mistake.
        assert_eq!(
            RgbaImage::new(&[0; 12], 2, 2).unwrap_err(),
            FogError::WrongBufferLength {
                expected: 16,
                actual: 12
            }
        );
    }

    #[test]
    fn reads_colours_and_ignores_alpha() {
        let image = RgbaImage::new(&[0, 0, 0, 9, 255, 51, 0, 77], 2, 1).unwrap();
        assert_eq!(image.color(1), [1.0, 0.2, 0.0]);
        assert_eq!(image.colors().nth(1), Some([1.0, 0.2, 0.0]));
    }

    #[test]
    fn transposing_swaps_rows_and_columns() {
        let plane = Plane {
            values: (0..70 * 37).map(|v| v as f32).collect(),
            width: 70,
            height: 37,
        };
        let swapped = plane.transposed();
        assert_eq!((swapped.width, swapped.height), (37, 70));
        assert_eq!(swapped.values[1], 70.0); // first value of the second row
        assert_eq!(swapped.transposed(), plane);
    }
}
