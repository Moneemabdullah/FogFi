// Simple numbers that describe a picture. No browser needed, so Node.js can test them.

/** The part of ImageData that is needed. Transparency is ignored. */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

export interface Measures {
  /** How many pixels have each brightness from 0 (black) to 255 (white). */
  histogram: Uint32Array;
  /** RMS contrast: the standard deviation of the brightness, 0 to 127.5. */
  contrast: number;
  /** Shannon entropy of the histogram in bits: 0 for one brightness, 8 for all equally often. */
  entropy: number;
  /**
   * The average gradient: how much the brightness changes, on average, from a
   * pixel to its neighbour on the right or below. 0 to 255.
   */
  sharpness: number;
}

const SCALE = 1000;

export function measure({ data, width, height }: Pixels): Measures {
  const count = width * height;
  const histogram = new Uint32Array(256);
  const above = new Int32Array(width); // the brightness of the row above
  const first = brightness(data, 0);
  let sum = 0;
  let squares = 0;
  let steps = 0;

  for (let y = 0, i = 0; y < height; y++) {
    let left = 0;
    for (let x = 0; x < width; x++, i += 4) {
      const value = brightness(data, i);
      histogram[((value + SCALE / 2) / SCALE) | 0]++;
      // Measured from the first pixel, so a flat picture gives exactly 0.
      const difference = value - first;
      sum += difference;
      squares += difference * difference;
      if (x > 0) steps += Math.abs(value - left);
      if (y > 0) steps += Math.abs(value - above[x]);
      left = value;
      above[x] = value;
    }
  }

  let entropy = 0;
  for (const pixels of histogram) {
    if (pixels > 0) entropy += (pixels / count) * Math.log2(count / pixels);
  }
  const neighbours = (width - 1) * height + width * (height - 1);
  return {
    histogram,
    // Rounding errors must not lead to the root of a negative number.
    contrast: Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2)) / SCALE,
    entropy,
    sharpness: neighbours > 0 ? steps / neighbours / SCALE : 0,
  };
}

/**
 * The same weights as `brightness` in the Rust engine (Rec. 601), but in
 * thousandths: whole numbers are faster and add up exactly.
 */
function brightness(data: ArrayLike<number>, i: number) {
  return 299 * data[i] + 587 * data[i + 1] + 114 * data[i + 2];
}
