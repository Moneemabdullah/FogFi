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
const SMOOTH: [f32; 2] = [0.015, 0.03];

/// Brightness compared with the fog: below the first value an area is no sky, above
/// the second it can be. Dark smooth areas, such as a road in fog, need fog removal.
const BRIGHT: [f32; 2] = [0.65, 0.85];

/// How much red or green exceeds blue, compared with the fog. Sky, snow and clouds
/// are grey or blue. Above the second value an area is a coloured object.
const WARM: [f32; 2] = [0.02, 0.05];

/// Close to a detail, up to this fraction of the longest side, nothing is protected:
/// fog around a faint object looks as smooth as a sky.
const NEARBY: usize = 20;

/// Brightness of the darkest parts of the picture, compared with the fog. A picture
/// with a sky also shows something dark below it. If even the darkest parts are
/// bright, there is fog everywhere, and what looks like a sky can hide a car.
const DARKEST: [f32; 2] = [0.35, 0.45];

/// Share of the pixels that count as the darkest parts.
const DARKEST_SHARE: f32 = 0.02;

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
    let mut levels = guide.values.clone();
    let position = (levels.len() as f32 * DARKEST_SHARE) as usize;
    let (_, &mut dark, _) = levels.select_nth_unstable_by(position, f32::total_cmp);
    let visible = 1.0 - ramp(dark / fog, DARKEST);

    let mut smooth = darkest;
    for (value, &negative) in smooth.values.iter_mut().zip(&brightest.values) {
        *value = 1.0 - ramp(-negative - *value, SMOOTH);
    }
    // The minimum spreads every detail, so that nothing is protected close to it.
    let mut map = window_minimum(&smooth, longest / NEARBY);
    for ((value, &level), color) in map.values.iter_mut().zip(&guide.values).zip(image.colors()) {
        let [r, g, b] = [0, 1, 2].map(|channel| color[channel] / light[channel]);
        *value *= visible * ramp(level / fog, BRIGHT) * (1.0 - ramp(r.max(g) - b, WARM));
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

    /// The finished map for grey pixels given by `level`, above a dark ground.
    fn protection(level: impl Fn(usize, usize) -> u8) -> Vec<f32> {
        let data: Vec<u8> = (0..200 * 200)
            .flat_map(|i| {
                let value = if i / 200 < 190 {
                    level(i % 200, i / 200)
                } else {
                    20
                };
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
            let mut data = crate::test_images::solid(50, 50, color);
            data[48 * 50 * 4..].fill(20); // ground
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
        assert!(at(70) > 0.7, "sky: {}", at(70));
        assert!(at(101) < 0.3, "object next to the edge: {}", at(101));
    }

    /// Reported with a photo of a car: its outline was so faint that the fog around
    /// it counted as sky, and the car stayed hidden.
    #[test]
    fn dense_fog_everywhere_is_not_sky() {
        let data: Vec<u8> = (0..200 * 200)
            .flat_map(|i| {
                if i / 200 < 100 {
                    [215, 215, 215, 255]
                } else {
                    [140, 140, 140, 255]
                }
            })
            .collect();
        let image = RgbaImage::new(&data, 200, 200).unwrap();
        let guide = Plane::from_colors(image, brightness);
        let values = sky_map(image, LIGHT).unwrap().apply(&guide).values;
        assert!(values[20 * 200 + 100] < 0.01, "{}", values[20 * 200 + 100]);
    }

    /// Something dark at the edge, such as a car's bonnet, must not hide the road.
    #[test]
    fn fog_around_a_faint_object_is_not_sky() {
        let values = protection(|x, y| match (x, y) {
            (90..110, 90..110) => 205,
            _ => 215,
        });
        assert!(
            values[100 * 200 + 100] < 0.1,
            "object: {}",
            values[100 * 200 + 100]
        );
        assert!(
            values[20 * 200 + 30] > 0.9,
            "far away: {}",
            values[20 * 200 + 30]
        );
    }
}
