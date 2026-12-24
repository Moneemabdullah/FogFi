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
use crate::image::Plane;

/// Smooths `input` along the edges of `guide`.
///
/// `radius` is how far the window reaches to each side. `epsilon` decides what
/// counts as an edge: higher values smooth more.
pub fn guided_filter(
    guide: &Plane,
    input: &Plane,
    radius: usize,
    epsilon: f32,
) -> Result<Plane, FogError> {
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
        a.values[i] = covariance / (variance + epsilon);
        b.values[i] -= a.values[i] * guide;
    }

    // Each pixel lies in many windows, so their a and b are averaged.
    let mut out = window_mean(&a, radius);
    let b = window_mean(&b, radius);
    for ((value, guide), b) in out.values.iter_mut().zip(&guide.values).zip(&b.values) {
        *value = *value * guide + b;
    }
    Ok(out)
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
    let rows = mean_along_rows(plane, radius);
    mean_along_rows(&rows.transposed(), radius).transposed()
}

fn mean_along_rows(plane: &Plane, radius: usize) -> Plane {
    let mut out = plane.clone();
    for (row, out) in plane
        .values
        .chunks_exact(plane.width)
        .zip(out.values.chunks_exact_mut(plane.width))
    {
        sliding_mean(row, radius, out);
    }
    out
}

/// Keeps a running sum: adds the value that enters the window and subtracts the
/// one that leaves, so the cost does not grow with the window size.
fn sliding_mean(row: &[f32], radius: usize, out: &mut [f32]) {
    let len = row.len();
    let radius = radius.min(len);
    // f64 keeps tiny rounding errors from adding up along the row.
    let mut sum: f64 = row[..radius].iter().map(|&v| f64::from(v)).sum();
    for (i, value) in out.iter_mut().enumerate() {
        if i + radius < len {
            sum += f64::from(row[i + radius]);
        }
        if i > radius {
            sum -= f64::from(row[i - radius - 1]);
        }
        let first = i.saturating_sub(radius);
        let last = (i + radius).min(len - 1);
        *value = (sum / (last - first + 1) as f64) as f32;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
