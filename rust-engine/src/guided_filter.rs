//! Guided filter: smooths a map, but keeps the edges of a guide image.
//!
//! The raw transmission map consists of squares, which would leave bright halos
//! around objects. A normal blur would remove the squares but also blur the
//! objects' outlines. The guided filter takes the outlines from the photo.
//!
//! In every window it assumes: output = a * guide + b.
//! - Where the guide has an edge, `a` is large and the edge is copied.
//! - Where the guide is flat, `a` is near 0 and the output is simply the average.

use crate::errors::FogError;
use crate::image::{Blend, Plane, mix};

/// The averaged maps `a` and `b`. They change slowly from pixel to pixel, so they
/// can be calculated on a small image and enlarged. Only the guide, which holds
/// the edges, needs full size ("Fast Guided Filter", He and Sun, 2015).
#[derive(Debug, PartialEq)]
pub struct Coefficients {
    a: Plane,
    b: Plane,
}

/// Prepares smoothing `input` along the edges of `guide`.
///
/// `radius` is how far the window reaches to each side. `epsilon` decides what
/// counts as an edge: higher values smooth more.
pub fn coefficients(
    guide: &Plane,
    input: &Plane,
    radius: usize,
    epsilon: f32,
) -> Result<Coefficients, FogError> {
    shaped(guide, input, radius, epsilon, |a| a)
}

/// Prepares removing noise from `image`. Between "smooth" and "keep" the change is
/// steeper than in `coefficients`, so weak texture stays while weaker noise goes.
pub(crate) fn without_noise(
    image: &Plane,
    radius: usize,
    epsilon: f32,
) -> Result<Coefficients, FogError> {
    shaped(image, image, radius, epsilon, |a| {
        a.powi(3) * (a * (a * 6.0 - 15.0) + 10.0)
    })
}

/// `shape` changes every `a` before the averaging.
fn shaped(
    guide: &Plane,
    input: &Plane,
    radius: usize,
    epsilon: f32,
    shape: impl Fn(f32) -> f32,
) -> Result<Coefficients, FogError> {
    if (guide.width, guide.height) != (input.width, input.height) {
        return Err(FogError::SizeMismatch);
    }
    if radius == 0 {
        return Err(FogError::InvalidRadius);
    }
    if !(epsilon > 0.0 && epsilon.is_finite()) {
        return Err(FogError::InvalidEpsilon(epsilon));
    }

    let mean_guide = window_mean(guide, radius);
    let mean_input = window_mean(input, radius);
    let mean_guide_squared = window_mean(&multiply(guide, guide), radius);
    let mean_product = window_mean(&multiply(guide, input), radius);

    // These two maps are overwritten with a and b, which saves memory.
    let mut a = mean_product;
    let mut b = mean_input;
    for i in 0..a.values.len() {
        let guide = mean_guide.values[i];
        // Variance: how much the guide changes inside the window.
        let variance = (mean_guide_squared.values[i] - guide * guide).max(0.0);
        // Covariance: how much the input changes together with the guide.
        let covariance = a.values[i] - guide * b.values[i];
        a.values[i] = shape(covariance / (variance + epsilon));
        b.values[i] -= a.values[i] * guide;
    }

    // Each pixel lies in many windows, so their a and b are averaged.
    Ok(Coefficients {
        a: window_mean(&a, radius),
        b: window_mean(&b, radius),
    })
}

impl Coefficients {
    /// A filter that returns the guide as it is.
    pub(crate) fn unchanged(guide: &Plane) -> Self {
        let filled = |value| Plane {
            values: vec![value; guide.values.len()],
            ..*guide
        };
        Self {
            a: filled(1.0),
            b: filled(0.0),
        }
    }

    /// One filter with the result `share * self + other_share * other`.
    pub(crate) fn combined(mut self, share: f32, other: &Self, other_share: f32) -> Self {
        for (plane, other) in [(&mut self.a, &other.a), (&mut self.b, &other.b)] {
            for (value, other) in plane.values.iter_mut().zip(&other.values) {
                *value = share * *value + other_share * other;
            }
        }
        self
    }

    /// Calculates the smoothed map for a guide of any size.
    pub fn apply(&self, guide: &Plane) -> Plane {
        let (width, height) = (guide.width, guide.height);
        let mut out = guide.clone();
        // The same for every row, so it is calculated only once.
        let blends_x: Vec<Blend> = (0..width)
            .map(|x| Blend::new(x, width, self.a.width))
            .collect();
        let mut row_a = vec![0.0; self.a.width];
        let mut row_b = vec![0.0; self.a.width];
        for (y, out) in out.values.chunks_exact_mut(width).enumerate() {
            let down = Blend::new(y, height, self.a.height);
            blend_rows(&self.a, &down, &mut row_a);
            blend_rows(&self.b, &down, &mut row_b);
            for (value, across) in out.iter_mut().zip(&blends_x) {
                let a = mix(row_a[across.first], row_a[across.second], across.amount);
                let b = mix(row_b[across.first], row_b[across.second], across.amount);
                *value = a * *value + b;
            }
        }
        out
    }
}

/// Mixes two rows of a map.
fn blend_rows(plane: &Plane, down: &Blend, out: &mut [f32]) {
    let (above, below) = (plane.row(down.first), plane.row(down.second));
    for ((out, above), below) in out.iter_mut().zip(above).zip(below) {
        *out = mix(*above, *below, down.amount);
    }
}

fn multiply(a: &Plane, b: &Plane) -> Plane {
    Plane {
        values: a.values.iter().zip(&b.values).map(|(a, b)| a * b).collect(),
        width: a.width,
        height: a.height,
    }
}

/// Average over a square window: along rows first, then along columns. At the
/// image border only the pixels that exist are counted.
fn window_mean(plane: &Plane, radius: usize) -> Plane {
    let rows = mean_along_columns(&plane.transposed(), radius).transposed();
    mean_along_columns(&rows, radius)
}

/// Keeps a running sum for each column: adds the row that enters the window and
/// subtracts the one that leaves, so the cost does not grow with the window size.
fn mean_along_columns(plane: &Plane, radius: usize) -> Plane {
    let height = plane.height;
    let radius = radius.min(height);
    // f64 keeps tiny rounding errors from adding up along the column.
    let mut sums = vec![0.0f64; plane.width];
    let add = |sums: &mut [f64], y| {
        for (sum, &value) in sums.iter_mut().zip(plane.row(y)) {
            *sum += f64::from(value);
        }
    };
    for y in 0..radius {
        add(&mut sums, y);
    }
    let mut out = Vec::with_capacity(plane.values.len());
    for y in 0..height {
        if y + radius < height {
            add(&mut sums, y + radius);
        }
        if y > radius {
            for (sum, &value) in sums.iter_mut().zip(plane.row(y - radius - 1)) {
                *sum -= f64::from(value);
            }
        }
        let first = y.saturating_sub(radius);
        let last = (y + radius).min(height - 1);
        let share = 1.0 / (last - first + 1) as f64;
        out.extend(sums.iter().map(|sum| (sum * share) as f32));
    }
    Plane {
        values: out,
        ..*plane
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The filter at one size, without a smaller copy.
    fn guided_filter(
        guide: &Plane,
        input: &Plane,
        radius: usize,
        epsilon: f32,
    ) -> Result<Plane, FogError> {
        Ok(coefficients(guide, input, radius, epsilon)?.apply(guide))
    }

    fn plane(width: usize, height: usize, f: impl Fn(usize, usize) -> f32) -> Plane {
        Plane {
            values: (0..width * height)
                .map(|i| f(i % width, i / width))
                .collect(),
            width,
            height,
        }
    }

    #[test]
    fn window_mean_equals_brute_force() {
        let (width, height) = (23, 14);
        let input = plane(width, height, |x, y| ((x * 37 + y * 11) % 17) as f32 / 17.0);
        for radius in [1, 2, 5, 13, 22, 60, usize::MAX] {
            let fast = window_mean(&input, radius);
            let r = radius.min(100);
            for y in 0..height {
                for x in 0..width {
                    let (mut sum, mut count) = (0.0, 0.0);
                    for yy in y.saturating_sub(r)..=(y + r).min(height - 1) {
                        for xx in x.saturating_sub(r)..=(x + r).min(width - 1) {
                            sum += input.values[yy * width + xx];
                            count += 1.0;
                        }
                    }
                    let value = fast.values[y * width + x];
                    assert!(
                        (value - sum / count).abs() < 1e-5,
                        "radius {radius}, x {x}, y {y}"
                    );
                }
            }
        }
    }

    #[test]
    fn keeps_an_edge_that_the_guide_has() {
        let step = plane(40, 40, |x, _| if x < 20 { 0.2 } else { 0.8 });
        let out = guided_filter(&step, &step, 8, 1e-4).unwrap();
        assert!((out.values[20 * 40 + 19] - 0.2).abs() < 0.02);
        assert!((out.values[20 * 40 + 20] - 0.8).abs() < 0.02);
    }

    #[test]
    fn smooths_what_the_guide_does_not_have() {
        let checkerboard = plane(20, 20, |x, y| ((x + y) % 2) as f32);
        let flat = plane(20, 20, |_, _| 0.5);
        let out = guided_filter(&flat, &checkerboard, 4, 1e-3).unwrap();
        assert!((out.values[10 * 20 + 10] - 0.5).abs() < 0.02);
    }

    /// a and b come from a guide of a quarter of the size, the edge from the large
    /// guide. It must stay sharp and must not move.
    #[test]
    fn a_larger_guide_keeps_its_sharp_edge() {
        let small = plane(20, 20, |x, _| if x < 10 { 0.2 } else { 0.8 });
        let large = plane(80, 80, |x, _| if x < 40 { 0.2 } else { 0.8 });
        let out = coefficients(&small, &small, 4, 1e-4).unwrap().apply(&large);
        assert_eq!((out.width, out.height), (80, 80));
        for (value, expected) in out.values.iter().zip(&large.values) {
            assert!((value - expected).abs() < 0.03, "{value} != {expected}");
        }
    }

    /// The reason this filter exists: the raw map's edge lies a few pixels away
    /// from the object's real edge, and the filter must move it there.
    #[test]
    fn moves_a_misplaced_edge_to_the_guides_edge() {
        let object = plane(60, 60, |x, _| if x < 30 { 0.1 } else { 0.9 });
        let raw = plane(60, 60, |x, _| if x < 37 { 0.7 } else { 0.3 });
        let out = guided_filter(&object, &raw, 15, 1e-3).unwrap();

        let row = &out.values[30 * 60..31 * 60];
        let step = |x: usize| (row[x] - row[x - 1]).abs();
        let sharpest = (1..60).max_by(|&a, &b| step(a).total_cmp(&step(b)));
        assert_eq!(sharpest, Some(30));
        assert!(step(37) < step(30) / 5.0, "the old edge must fade: {row:?}");
    }

    #[test]
    fn rejects_invalid_input() {
        let wide = plane(4, 2, |_, _| 0.0);
        let tall = plane(2, 4, |_, _| 0.0);
        assert_eq!(
            guided_filter(&wide, &tall, 1, 0.1),
            Err(FogError::SizeMismatch)
        );
        assert_eq!(
            guided_filter(&wide, &wide, 0, 0.1),
            Err(FogError::InvalidRadius)
        );
        for epsilon in [0.0, -1.0, f32::NAN, f32::INFINITY] {
            assert!(matches!(
                guided_filter(&wide, &wide, 1, epsilon),
                Err(FogError::InvalidEpsilon(_))
            ));
        }
    }
}
