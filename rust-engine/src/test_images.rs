//! Generated RGBA images for the tests. Not part of the finished engine.

use crate::image::Color;

/// Every pixel has the same colour.
pub fn solid(width: usize, height: usize, [r, g, b]: [u8; 3]) -> Vec<u8> {
    [r, g, b, 255].repeat(width * height)
}

/// Random-looking pixels that are the same on every run.
pub fn noise(width: usize, height: usize, seed: u32) -> Vec<u8> {
    let mut state = seed.max(1);
    (0..width * height * 4)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            (state >> 16) as u8
        })
        .collect()
}

/// A colourful clear scene. As in most outdoor photos, every small area has a
/// pixel that is dark in at least one channel.
pub fn scene(width: usize, height: usize) -> Vec<u8> {
    const COLORS: [[u8; 4]; 4] = [
        [200, 60, 5, 255],
        [10, 130, 40, 255],
        [5, 50, 160, 255],
        [150, 140, 8, 255],
    ];
    (0..width * height)
        .flat_map(|i| COLORS[((i % width) / 12 + 3 * ((i / width) / 10)) % 4])
        .collect()
}

/// Adds fog with the atmospheric scattering model: I = J * t + A * (1 - t).
/// `t(x, y)` gives the transmission of each pixel.
pub fn add_fog(
    clear: &[u8],
    width: usize,
    light: Color,
    t: impl Fn(usize, usize) -> f32,
) -> Vec<u8> {
    let mut foggy = clear.to_vec();
    for (i, pixel) in foggy.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        let t = t(i % width, i / width);
        for channel in 0..3 {
            let value = f32::from(pixel[channel]) / 255.0 * t + light[channel] * (1.0 - t);
            pixel[channel] = (value * 255.0).round() as u8;
        }
    }
    foggy
}
