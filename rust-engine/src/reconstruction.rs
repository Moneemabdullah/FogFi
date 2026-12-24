//! Reconstruction: solves the fog model for the clear scene.
//!
//! The fog model:  I = J * t + A * (1 - t)
//! Solved for J:   J = (I - A) / max(t, t_min) + A

use crate::errors::FogError;
use crate::image::{Color, Plane, RgbaImage, to_color};

/// Removes the fog and returns new RGBA bytes. Alpha is copied unchanged.
///
/// `t_min` limits the division. Where fog hides almost everything, `t` is near 0
/// and dividing by it would turn faint camera noise into bright speckles.
pub fn reconstruct(
    image: RgbaImage,
    light: Color,
    transmission: &Plane,
    t_min: f32,
) -> Result<Vec<u8>, FogError> {
    if (image.width(), image.height()) != (transmission.width(), transmission.height()) {
        return Err(FogError::SizeMismatch);
    }
    if !(t_min > 0.0 && t_min <= 1.0) {
        return Err(FogError::InvalidMinTransmission(t_min));
    }

    let mut out = Vec::with_capacity(transmission.values().len() * 4);
    for (pixel, &t) in image.pixels().iter().zip(transmission.values()) {
        let t = t.max(t_min);
        let color = to_color(pixel);
        for channel in 0..3 {
            out.push(to_byte(
                (color[channel] - light[channel]) / t + light[channel],
            ));
        }
        out.push(pixel[3]);
    }
    Ok(out)
}

/// Converts 0..1 to 0..255. In Rust, `as u8` limits values that do not fit
/// to 0 or 255 instead of wrapping around.
fn to_byte(value: f32) -> u8 {
    (value * 255.0).round() as u8
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_images::{add_fog, noise, solid};

    fn flat_map(width: usize, height: usize, t: f32) -> Plane {
        Plane {
            values: vec![t; width * height],
            width,
            height,
        }
    }

    #[test]
    fn undoes_known_fog() {
        let light = [0.8, 0.82, 0.85];
        let clear = noise(12, 9, 3);
        let foggy = add_fog(&clear, 12, light, |_, _| 0.6);
        let image = RgbaImage::new(&foggy, 12, 9).unwrap();
        let result = reconstruct(image, light, &flat_map(12, 9, 0.6), 0.1).unwrap();
        for (found, expected) in result.iter().zip(&clear) {
            // The foggy image was rounded to whole bytes, so allow 1 step.
            assert!(found.abs_diff(*expected) <= 1, "{found} != {expected}");
        }
    }

    #[test]
    fn full_transmission_changes_nothing() {
        // Random bytes, so this also checks that alpha is preserved.
        let data = noise(8, 8, 1);
        let image = RgbaImage::new(&data, 8, 8).unwrap();
        let result = reconstruct(image, [0.9; 3], &flat_map(8, 8, 1.0), 0.1).unwrap();
        assert_eq!(result, data);
    }

    #[test]
    fn minimum_transmission_limits_the_change() {
        // (0.6 - 0.8) / 0.5 + 0.8 = 0.4, although the map says 0.
        let data = solid(2, 2, [153; 3]);
        let image = RgbaImage::new(&data, 2, 2).unwrap();
        let result = reconstruct(image, [0.8; 3], &flat_map(2, 2, 0.0), 0.5).unwrap();
        assert_eq!(result, solid(2, 2, [102; 3]));
    }

    #[test]
    fn values_outside_the_range_are_limited() {
        let data = [0, 255, 128, 255];
        let image = RgbaImage::new(&data, 1, 1).unwrap();
        let result = reconstruct(image, [0.5; 3], &flat_map(1, 1, 0.1), 0.1).unwrap();
        assert_eq!(result[..2], [0, 255]);
    }

    #[test]
    fn rejects_invalid_input() {
        let image = RgbaImage::new(&[0; 8], 2, 1).unwrap();
        assert_eq!(
            reconstruct(image, [0.8; 3], &flat_map(1, 2, 0.5), 0.1),
            Err(FogError::SizeMismatch)
        );
        for t_min in [0.0, -0.1, 1.1, f32::NAN] {
            assert!(matches!(
                reconstruct(image, [0.8; 3], &flat_map(2, 1, 0.5), t_min),
                Err(FogError::InvalidMinTransmission(_))
            ));
        }
    }
}
