/**
 * The most pixels to process. Larger photos are scaled down.
 *
 * The engine needs about 55 bytes of WebAssembly memory per pixel, so 8 million
 * pixels take about 420 MB. The 48 million pixels of a large phone photo would
 * take 2.5 GB, more than a phone browser allows. The limit also stays below the
 * 16.7 million pixels that a canvas can have in Safari on an iPhone.
 */
export const MAX_PIXELS = 8_000_000;
/** The longest side a canvas can have in every current browser. */
export const MAX_SIDE = 8192;

/** The size to process: the same shape, within both limits. */
export function fitPhoto(width: number, height: number) {
  const scale = Math.min(
    1,
    Math.sqrt(MAX_PIXELS / (width * height)),
    MAX_SIDE / Math.max(width, height),
  );
  return {
    // Rounded down, because rounding up could exceed the limit.
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}
