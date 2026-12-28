//! The two image types the algorithms work with.

use std::ops::Range;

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

    /// Returns smaller copies whose longest side has `side` pixels, or `None` if
    /// `side` is 0 or the image is not larger than that.
    ///
    /// Every new pixel stands for a block of pixels in this image.
    pub(crate) fn shrunk(&self, side: usize) -> Option<SmallCopies> {
        let longest = self.width.max(self.height);
        if side == 0 || longest <= side {
            return None;
        }
        // Keeps the proportions. A very thin image must not become 0 pixels wide.
        let new_length = |old: usize| scaled(old, side, longest).max(1);
        let (width, height) = (new_length(self.width), new_length(self.height));

        let columns: Vec<_> = (0..width).map(|x| block(x, width, self.width)).collect();
        let mut average = Vec::with_capacity(width * height * 4);
        let mut darkest = Vec::with_capacity(width * height * 4);
        let mut row = vec![([0u64; 4], [255u8; 4]); width]; // sum and minimum
        for y in 0..height {
            let rows = block(y, height, self.height);
            row.fill(([0; 4], [255; 4]));
            for pixels in self.rows(rows.clone()) {
                for ((sum, least), columns) in row.iter_mut().zip(&columns) {
                    // Adding in u32 first is faster than using u64 throughout.
                    let mut row_sum = [0u32; 4];
                    for pixel in &pixels[columns.clone()] {
                        for channel in 0..4 {
                            row_sum[channel] += u32::from(pixel[channel]);
                            least[channel] = least[channel].min(pixel[channel]);
                        }
                    }
                    for channel in 0..4 {
                        sum[channel] += u64::from(row_sum[channel]);
                    }
                }
            }
            for ((sum, least), columns) in row.iter().zip(&columns) {
                let count = (rows.len() * columns.len()) as u64;
                average.extend(sum.map(|sum| ((sum + count / 2) / count) as u8));
                darkest.extend(least);
            }
        }
        Some(SmallCopies {
            average,
            darkest,
            width,
            height,
        })
    }

    /// The pixels of some rows, one slice for each row.
    pub(crate) fn rows(&self, rows: Range<usize>) -> impl Iterator<Item = &'a [[u8; 4]]> {
        self.pixels()[rows.start * self.width..rows.end * self.width].chunks_exact(self.width)
    }
}

/// Two smaller copies of the same image. Made by `RgbaImage::shrunk`.
pub(crate) struct SmallCopies {
    average: Vec<u8>,
    darkest: Vec<u8>,
    width: usize,
    height: usize,
}

impl SmallCopies {
    /// The average colour of every block: a normal small picture.
    pub(crate) fn average(&self) -> RgbaImage<'_> {
        self.image(&self.average)
    }

    /// The lowest red, green and blue of every block.
    ///
    /// The dark channel looks for small dark spots. Averaging mixes them with
    /// their surroundings, and the engine would then see too much fog.
    pub(crate) fn darkest(&self) -> RgbaImage<'_> {
        self.image(&self.darkest)
    }

    fn image<'a>(&self, data: &'a [u8]) -> RgbaImage<'a> {
        RgbaImage {
            data,
            width: self.width,
            height: self.height,
        }
    }
}

/// `length * new / old`, rounded. Uses u64 because the product of two lengths may
/// not fit into the 32 bits that a usize has in WebAssembly.
pub(crate) fn scaled(length: usize, new: usize, old: usize) -> usize {
    ((length as u64 * new as u64 + old as u64 / 2) / old as u64) as usize
}

/// The old positions that are averaged for position `i` of the smaller copy.
fn block(i: usize, new_length: usize, old_length: usize) -> Range<usize> {
    let start = |i: usize| (i as u64 * old_length as u64 / new_length as u64) as usize;
    start(i)..start(i + 1)
}

/// Where a position lies between the centres of cells that are larger than one
/// pixel, such as the pixels of a smaller copy or the tiles of CLAHE.
pub(crate) struct Blend {
    pub(crate) first: usize,
    pub(crate) second: usize,
    /// How far the position is from the first centre to the second, 0 to 1.
    pub(crate) amount: f32,
}

impl Blend {
    pub(crate) fn new(position: usize, length: usize, cells: usize) -> Blend {
        let in_cells = (position as f32 + 0.5) * cells as f32 / length as f32 - 0.5;
        // Positions beyond the outermost centres use only the outermost cell.
        let in_cells = in_cells.clamp(0.0, (cells - 1) as f32);
        let first = in_cells as usize; // rounds down
        Blend {
            first,
            second: (first + 1).min(cells - 1),
            amount: in_cells - first as f32,
        }
    }
}

pub(crate) fn mix(a: f32, b: f32, amount: f32) -> f32 {
    a + (b - a) * amount
}

/// Rounds to a whole number and limits it to 0 to 255.
///
/// The way over i32 looks longer than `value.round() as u8`, but WebAssembly has
/// fast instructions for exactly these steps: removing the fog at full size with
/// it took a third of the time.
pub(crate) fn to_byte(value: f32) -> u8 {
    ((value + 0.5) as i32).clamp(0, 255) as u8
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

    /// A grey picture of the map in the given size: 0 = black, 1 = white.
    pub(crate) fn to_grey(&self, width: usize, height: usize) -> Vec<u8> {
        let across: Vec<Blend> = (0..width)
            .map(|x| Blend::new(x, width, self.width))
            .collect();
        let mut out = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            let down = Blend::new(y, height, self.height);
            let (above, below) = (self.row(down.first), self.row(down.second));
            for x in &across {
                let above = mix(above[x.first], above[x.second], x.amount);
                let below = mix(below[x.first], below[x.second], x.amount);
                let grey = to_byte(mix(above, below, down.amount) * 255.0);
                out.extend([grey, grey, grey, 255]);
            }
        }
        out
    }

    /// The values of row number `y`.
    pub(crate) fn row(&self, y: usize) -> &[f32] {
        &self.values[y * self.width..(y + 1) * self.width]
    }

    /// Swaps rows and columns, so that code written for columns can handle rows.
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
    fn shrinking_keeps_the_average_and_the_darkest_value() {
        // Four pixels become two. Red, green and blue differ on purpose.
        let data = [
            [10, 90, 0, 255],
            [21, 50, 0, 255],
            [200, 0, 7, 255],
            [100, 9, 7, 255],
        ];
        let image = RgbaImage::new(data.as_flattened(), 4, 1).unwrap();
        let copies = image.shrunk(2).unwrap();
        let average = [[16, 70, 0, 255], [150, 5, 7, 255]]; // 15.5 and 4.5 round up
        assert_eq!(copies.average().pixels(), average);
        let darkest = [[10, 50, 0, 255], [100, 0, 7, 255]];
        assert_eq!(copies.darkest().pixels(), darkest);
    }

    #[test]
    fn shrinking_uses_every_pixel_once() {
        // 7 x 5 does not divide evenly into 3 x 2, so the blocks differ in size.
        let covered = |new, old| (0..new).flat_map(move |i| block(i, new, old));
        assert!(covered(3, 7).eq(0..7));
        assert!(covered(2, 5).eq(0..5));
    }

    #[test]
    fn shrinking_keeps_the_proportions() {
        let size = |width: usize, height: usize, side| {
            let data = vec![0; width * height * 4];
            let copies = RgbaImage::new(&data, width, height).unwrap().shrunk(side);
            copies.map(|copies| (copies.width, copies.height))
        };
        assert_eq!(size(64, 36, 32), Some((32, 18)));
        assert_eq!(size(36, 64, 32), Some((18, 32)));
        assert_eq!(size(500, 2, 10), Some((10, 1))); // never 0
        assert_eq!(size(64, 36, 0), None);
        assert_eq!(size(64, 36, 64), None);
        assert_eq!(size(64, 36, usize::MAX), None);
    }

    #[test]
    fn bytes_are_rounded_and_limited() {
        for byte in 0..=255 {
            assert_eq!(to_byte(f32::from(byte) / 255.0 * 255.0), byte);
        }
        let cases = [
            (-300.0, 0),
            (-0.4, 0),
            (1.4, 1),
            (1.6, 2),
            (254.6, 255),
            (1e9, 255),
        ];
        for (value, expected) in cases {
            assert_eq!(to_byte(value), expected, "{value}");
        }
    }

    #[test]
    fn a_map_becomes_a_grey_picture_of_any_size() {
        let plane = Plane {
            values: vec![0.0, 1.0, -3.0, 9.0], // the last two are out of range
            width: 2,
            height: 2,
        };
        let greys = |width, height| -> Vec<u8> {
            let data = plane.to_grey(width, height);
            let pixels = data.as_chunks::<4>().0.iter();
            pixels
                .map(|&[r, g, b, a]| {
                    assert_eq!((r, g, b, a), (r, r, r, 255));
                    r
                })
                .collect()
        };
        assert_eq!(greys(2, 2), [0, 255, 0, 255]);
        assert_eq!(greys(4, 1).len(), 4);
        // Between the centres of two pixels the values are blended.
        assert_eq!(greys(4, 2)[..4], [0, 64, 191, 255]);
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
