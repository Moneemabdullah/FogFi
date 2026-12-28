//! Automatic strength: chooses how much fog to remove from how much there is.

use crate::image::{Color, Plane, RgbaImage};
use crate::sky::ramp;

/// Average fog density: up to the first value nothing is removed, because clear
/// pictures are not perfectly dark either. From the second on, the most is removed.
/// That is early, because a dark car bonnet lowers the average of a foggy road.
const FOGGY: [f32; 2] = [0.1, 0.3];

/// The most that is removed. Even more turns dense fog blue and noisy.
const STRONGEST: f32 = 0.9;

/// How much blue exceeds red, compared with the fog. Above the second value an area
/// is a blue sky or a blue object, but not fog.
const BLUE: [f32; 2] = [0.15, 0.3];

/// Returns omega: the denser the average fog, the higher.
///
/// `sky` is 1 where a sky is protected. It looks like fog, so it does not count.
pub(crate) fn automatic_strength(
    image: RgbaImage,
    light: Color,
    density: &Plane,
    sky: &Plane,
) -> f32 {
    let (mut sum, mut count) = (0.0, 0.0);
    let maps = density.values.iter().zip(&sky.values);
    for ([r, _, b], (density, sky)) in image.colors().zip(maps) {
        let blue = ramp(b / light[2] - r / light[0], BLUE);
        let land = (1.0 - sky.clamp(0.0, 1.0)) * (1.0 - blue);
        sum += land * density.min(1.0);
        count += land;
    }
    // `max` prevents a division by 0 if there is nothing but sky.
    STRONGEST * ramp(sum / f32::max(count, 1.0), FOGGY)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_images::solid;

    /// The strength for a picture whose upper half has the given colour, density and
    /// sky protection. The lower half is black and free of fog.
    fn strength(color: [u8; 3], density: f32, sky: f32) -> f32 {
        let mut data = solid(10, 10, color);
        data[200..].copy_from_slice(&solid(10, 5, [0; 3]));
        let image = RgbaImage::new(&data, 10, 10).unwrap();
        let map = |upper| Plane {
            values: (0..100).map(|i| if i < 50 { upper } else { 0.0 }).collect(),
            width: 10,
            height: 10,
        };
        automatic_strength(image, [0.8; 3], &map(density), &map(sky))
    }

    #[test]
    fn denser_fog_gives_more_strength() {
        let grey = [150; 3];
        assert_eq!(strength(grey, 0.1, 0.0), 0.0); // average 0.05
        assert!((strength(grey, 0.4, 0.0) - STRONGEST / 2.0).abs() < 1e-5); // average 0.2
        assert_eq!(strength(grey, 0.8, 0.0), STRONGEST); // average 0.4
        // Pixels brighter than the fog count as nothing but fog.
        assert_eq!(strength(grey, 90.0, 0.0), strength(grey, 1.0, 0.0));
    }

    #[test]
    fn sky_does_not_count_as_fog() {
        assert_eq!(strength([200; 3], 1.0, 1.0), 0.0, "protected");
        assert_eq!(strength([80, 130, 200], 0.4, 0.0), 0.0, "blue");
        assert!(strength([160, 170, 180], 0.8, 0.0) > 0.8, "bluish fog");
    }

    #[test]
    fn nothing_but_sky_gives_zero() {
        let data = solid(4, 4, [200; 3]);
        let image = RgbaImage::new(&data, 4, 4).unwrap();
        let full = Plane::from_colors(image, |_| 1.0);
        assert_eq!(automatic_strength(image, [0.8; 3], &full, &full), 0.0);
    }
}
