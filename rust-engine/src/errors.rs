//! The one error type used by the whole engine.

use std::fmt;

use crate::image::Color;

/// Everything that can be wrong with the input.
///
/// An `enum` lists all possible cases. Each case can carry its own details.
#[derive(Debug, Clone, PartialEq)]
pub enum FogError {
    /// Width or height is zero, or the image is too large to address.
    InvalidDimensions { width: usize, height: usize },
    /// The number of bytes is not width x height x 4.
    WrongBufferLength { expected: usize, actual: usize },
    /// Two inputs that must have the same size do not.
    SizeMismatch,
    /// The dark channel window has no centre pixel.
    InvalidKernel(usize),
    /// Omega is outside 0 to 1.
    InvalidOmega(f32),
    /// A fog colour channel is not above 0 and at most 1.
    InvalidLight(Color),
    /// The guided filter radius is 0.
    InvalidRadius,
    /// The guided filter epsilon is not above 0.
    InvalidEpsilon(f32),
    /// The minimum transmission is not above 0 and at most 1.
    InvalidMinTransmission(f32),
    /// The CLAHE clip limit is below 1.
    InvalidClipLimit(f32),
}

/// The text shown to the user.
impl fmt::Display for FogError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidDimensions { width, height } => {
                write!(f, "invalid image size: {width} x {height}")
            }
            Self::WrongBufferLength { expected, actual } => {
                write!(
                    f,
                    "wrong image data: expected {expected} bytes, got {actual}"
                )
            }
            Self::SizeMismatch => write!(f, "the image and the map have different sizes"),
            Self::InvalidKernel(kernel) => {
                write!(
                    f,
                    "dark channel kernel must be odd and at least 1, got {kernel}"
                )
            }
            Self::InvalidOmega(omega) => {
                write!(f, "omega must be from 0 to 1, got {omega}")
            }
            Self::InvalidRadius => write!(f, "guided filter radius must be at least 1"),
            Self::InvalidEpsilon(epsilon) => {
                write!(f, "guided filter epsilon must be above 0, got {epsilon}")
            }
            Self::InvalidMinTransmission(t_min) => {
                write!(
                    f,
                    "minimum transmission must be above 0 and at most 1, got {t_min}"
                )
            }
            Self::InvalidClipLimit(limit) => {
                write!(f, "CLAHE clip limit must be at least 1, got {limit}")
            }
            Self::InvalidLight(light) => {
                write!(
                    f,
                    "atmospheric light must be above 0 and at most 1, got {light:?}"
                )
            }
        }
    }
}

impl std::error::Error for FogError {}
