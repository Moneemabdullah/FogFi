//! Sky protection: finds bright, smooth areas such as sky, snow and white walls.
//!
//! They contain nothing dark, so the dark channel mistakes them for dense fog.
//! Removing that "fog" makes them too dark and turns camera noise into blotches.
//! Nothing is lost by leaving them alone: a smooth area hides no detail.

use crate::dark_channel::window_minimum;
use crate::errors::FogError;
use crate::guided_filter::{Coefficients, coefficients};
use crate::image::{Color, Plane, RgbaImage, brightness};

/// Longest side of the copy on which the sky is searched. A small copy averages
/// camera noise away, which would otherwise look like detail.
pub(crate) const SKY_SIDE: usize = 160;

/// Difference between the brightest and darkest pixel nearby: below the first value
/// an area counts as smooth, above the second it does not.
const SMOOTH: [f32; 2] = [0.015, 0.05];

/// Brightness compared with the fog: below the first value an area is no sky, above
/// the second it can be. Dark smooth areas, such as a road in fog, need fog removal.
const BRIGHT: [f32; 2] = [0.65, 0.85];

/// How much red or green exceeds blue, compared with the fog. Sky, snow and clouds
/// are grey or blue. Above the second value an area is a coloured object.
const WARM: [f32; 2] = [0.02, 0.05];

/// Smoothing strength of the guided filter for this map.
const EPSILON: f32 = 0.001;

/// Finds how sky-like each area is: 0 = remove fog as usual, 1 = protect.
///
/// The result still has to be applied to the brightness of the full image, which
/// aligns the border of the sky with the objects in front of it.
pub(crate) fn sky_map(image: RgbaImage, light: Color) -> Result<Coefficients, FogError> {
    let guide = Plane::from_colors(image, brightness);
    let longest = image.width().max(image.height());
    let radius = (longest / 100).max(1);

    let darkest = window_minimum(&guide, radius);
    let mut negative = guide.clone();
    negative
        .values
        .iter_mut()
        .for_each(|value| *value = -*value);
    // The minimum of the negative values is the negative maximum.
    let brightest = window_minimum(&negative, radius);

    let fog = brightness(light);
    let mut map = darkest;
    for (((value, &negative), &level), color) in map
        .values
        .iter_mut()
        .zip(&brightest.values)
        .zip(&guide.values)
        .zip(image.colors())
    {
        let range = -negative - *value;
        let [r, g, b] = [0, 1, 2].map(|channel| color[channel] / light[channel]);
        *value = (1.0 - ramp(range, SMOOTH))
            * ramp(level / fog, BRIGHT)
            * (1.0 - ramp(r.max(g) - b, WARM));
    }
    coefficients(&guide, &map, (longest / 20).max(1), EPSILON)
}

/// Rises evenly from 0 at `start` to 1 at `end`.
pub(crate) fn ramp(value: f32, [start, end]: [f32; 2]) -> f32 {
    ((value - start) / (end - start)).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIGHT: Color = [0.86; 3];

    /// The finished map for grey pixels given by `level`.
    fn protection(level: impl Fn(usize, usize) -> u8) -> Vec<f32> {
        let data: Vec<u8> = (0..200 * 200)
            .flat_map(|i| {
                let value = level(i % 200, i / 200);
                [value, value, value, 255]
            })
            .collect();
        let image = RgbaImage::new(&data, 200, 200).unwrap();
        let guide = Plane::from_colors(image, brightness);
        sky_map(image, LIGHT).unwrap().apply(&guide).values
    }

    #[test]
    fn protects_bright_smooth_areas_only() {
        let middle = |values: Vec<f32>| values[100 * 200 + 100];
        assert!(middle(protection(|_, _| 215)) > 0.99, "sky");
        assert!(
            middle(protection(|_, y| 180 + (y / 6) as u8)) > 0.9,
            "gradient"
        );
        assert!(
            middle(protection(|x, y| 210 + ((x * 7 + y * 3) % 4) as u8)) > 0.9,
            "noise"
        );
        assert!(middle(protection(|_, _| 110)) < 0.01, "smooth but dark");
        assert!(
            middle(protection(|x, _| 180 + (x % 4 * 12) as u8)) < 0.01,
            "detail"
        );
    }

    /// A smooth wall in fog: blue may be a sky, red and green may not.
    #[test]
    fn coloured_objects_are_not_sky() {
        let protected = |color: [u8; 3]| {
            let data = crate::test_images::solid(50, 50, color);
            let image = RgbaImage::new(&data, 50, 50).unwrap();
            let guide = Plane::from_colors(image, brightness);
            sky_map(image, LIGHT).unwrap().apply(&guide).values[0]
        };
        assert!(protected([185, 200, 225]) > 0.99, "pale blue");
        assert!(protected([225, 200, 200]) < 0.01, "red");
        assert!(protected([195, 220, 195]) < 0.01, "green");
    }

    #[test]
    fn follows_the_edge_of_an_object() {
        let values = protection(|_, y| if y < 100 { 215 } else { 60 });
        let at = |y: usize| values[y * 200 + 100];
        assert!(at(98) > 0.7, "sky next to the edge: {}", at(98));
        assert!(at(101) < 0.3, "object next to the edge: {}", at(101));
    }
}
