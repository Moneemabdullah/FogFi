//! Atmospheric light: the colour of the fog itself, called A in the formulas.

use crate::errors::FogError;
use crate::image::{Color, Plane, RgbaImage, to_byte};

/// Lowest value returned. The next step divides by A, so it must not be 0, which
/// a completely black image would otherwise give.
const DARKEST_LIGHT: f32 = 0.05;

/// Average colour of the haziest 0.1% of pixels (at least one).
///
/// The haziest pixels are those with the highest dark channel. Choosing them by
/// brightness instead would pick lamps and white cars.
pub fn atmospheric_light(image: RgbaImage, dark: &Plane) -> Result<Color, FogError> {
    if (image.width(), image.height()) != (dark.width(), dark.height()) {
        return Err(FogError::SizeMismatch);
    }
    let dark = dark.values();
    let count = (dark.len() / 1000).max(1);

    // The values come from bytes, so there are only 256 different ones. Counting
    // them shows how hazy the haziest pixels are, without sorting anything.
    let mut histogram = [0; 256];
    for &value in dark {
        histogram[usize::from(to_byte(value * 255.0))] += 1;
    }
    let mut limit = 255;
    let mut hazier = 0; // pixels above the limit
    while hazier + histogram[limit] < count {
        hazier += histogram[limit];
        limit -= 1;
    }

    // All pixels above the limit count. Pixels exactly at the limit fill the
    // remaining places in order of position: same image, same result.
    let mut places = count - hazier;
    let mut sum = [0.0; 3];
    for (index, &value) in dark.iter().enumerate() {
        let level = usize::from(to_byte(value * 255.0));
        if level < limit || (level == limit && places == 0) {
            continue;
        }
        if level == limit {
            places -= 1;
        }
        let color = image.color(index);
        for channel in 0..3 {
            sum[channel] += color[channel];
        }
    }
    Ok(sum.map(|total| (total / count as f32).clamp(DARKEST_LIGHT, 1.0)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dark_channel::dark_channel;
    use crate::test_images::solid;

    fn light_of(data: &[u8], width: usize, height: usize, kernel: usize) -> Color {
        let image = RgbaImage::new(data, width, height).unwrap();
        atmospheric_light(image, &dark_channel(image, kernel).unwrap()).unwrap()
    }

    #[test]
    fn finds_the_fog_colour_and_ignores_a_lamp() {
        // Dark scene, fog in the top third, and one pure white lamp pixel.
        let (width, height) = (60, 60);
        let mut data = solid(width, height, [40, 40, 40]);
        let fog = solid(width, 20, [200, 210, 220]);
        data[..fog.len()].copy_from_slice(&fog);
        let lamp = (45 * width + 30) * 4;
        data[lamp..lamp + 4].fill(255);

        let light = light_of(&data, width, height, 7);

        for (found, expected) in light.iter().zip([200.0, 210.0, 220.0]) {
            assert!((found - expected / 255.0).abs() < 1e-3, "{light:?}");
        }
    }

    #[test]
    fn averages_the_haziest_thousandth() {
        // 2000 pixels, so exactly the 2 haziest ones count.
        let mut data = solid(50, 40, [0, 0, 0]);
        data[..12].copy_from_slice(&[100, 100, 100, 255, 200, 200, 200, 255, 50, 50, 50, 255]);
        let light = light_of(&data, 50, 40, 1);
        assert!((light[0] - 150.0 / 255.0).abs() < 1e-5, "{light:?}");
    }

    /// Without a fixed rule, the colour could jump between equally hazy places.
    #[test]
    fn equally_hazy_pixels_count_in_order_of_position() {
        // All 2000 pixels have the dark channel 100. The first two are redder.
        let mut data = solid(50, 40, [100, 100, 100]);
        data[0] = 180;
        data[4] = 220;
        let light = light_of(&data, 50, 40, 1);
        assert!((light[0] - 200.0 / 255.0).abs() < 1e-5, "{light:?}");
    }

    #[test]
    fn black_and_white_images_give_safe_values() {
        assert_eq!(light_of(&solid(3, 3, [0; 3]), 3, 3, 3), [DARKEST_LIGHT; 3]);
        assert_eq!(light_of(&solid(50, 50, [255; 3]), 50, 50, 3), [1.0; 3]);
    }

    #[test]
    fn rejects_a_map_of_another_size() {
        let data = solid(4, 2, [9; 3]);
        let wide = RgbaImage::new(&data, 4, 2).unwrap();
        let tall = RgbaImage::new(&data, 2, 4).unwrap();
        let dark = dark_channel(tall, 3).unwrap();
        assert_eq!(atmospheric_light(wide, &dark), Err(FogError::SizeMismatch));
    }
}
