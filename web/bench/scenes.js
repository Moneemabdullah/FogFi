// Generated landscapes for the quality check and the engine tests.

/**
 * `sky`: colour at the top and at the horizon. `light`: colour of the fog.
 * `far` and `near`: share of light that passes the fog at the horizon and at the
 * bottom. 1 = no fog.
 */
export const SCENES = {
  "clear day, white sky": { sky: [[205, 210, 215], [232, 234, 236]], light: [232, 234, 236], far: 1, near: 1 },
  "clear day, blue sky": { sky: [[70, 125, 205], [175, 200, 230]], light: [175, 200, 230], far: 1, near: 1 },
  "light haze": { sky: [[150, 178, 214], [205, 212, 220]], light: [205, 212, 220], far: 0.75, near: 1 },
  "light fog, grey sky": { sky: [[175, 180, 186], [214, 216, 219]], light: [214, 216, 219], far: 0.4, near: 0.95 },
  "light fog, pale blue sky": { sky: [[150, 178, 214], [205, 212, 220]], light: [205, 212, 220], far: 0.4, near: 0.95 },
  "dense fog": { sky: [[190, 194, 199], [205, 208, 212]], light: [205, 208, 212], far: 0.08, near: 0.7 },
};

const LAND = [[70, 95, 35], [120, 90, 55], [45, 60, 40], [150, 130, 95], [90, 30, 25]];
const NOISE = 2; // strongest camera noise, in steps of 255

/** The same numbers on every run, from -1 to 1. */
function noiseSource() {
  let state = 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state / 2 ** 31;
  };
}

/**
 * Sky above a wavy horizon, coloured fields with dark gaps below. Everything is
 * placed relative to the size, so every size shows the same scene.
 */
export function makeScene(name, width, height) {
  const { sky, light, far, near } = SCENES[name];
  const clear = new Uint8ClampedArray(width * height * 4);
  const foggy = new Uint8ClampedArray(width * height * 4);
  const isSky = new Uint8Array(width * height);
  const noise = noiseSource();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = [x / width, y / height];
      const horizon = 0.45 + 0.05 * Math.sin(u * 9);
      const index = y * width + x;
      let color;
      let t = 1;
      if (v < horizon) {
        isSky[index] = 1;
        color = sky[0].map((top, i) => top + (sky[1][i] - top) * (v / horizon));
      } else {
        const depth = (v - horizon) / (1 - horizon); // 0 = far away, 1 = near
        t = far + (near - far) * depth;
        const field = Math.floor(u * 40) + 3 * Math.floor(v * 40);
        const gap = (u * 40) % 1 < 0.2;
        color = gap ? [18, 20, 12] : LAND[field % LAND.length];
      }
      const grain = noise() * NOISE;
      clear.set([...color, 255], index * 4);
      foggy.set([...color.map((c, i) => c * t + light[i] * (1 - t) + grain), 255], index * 4);
    }
  }
  return { width, height, clear, foggy, isSky };
}

/**
 * Compares a result with the clear picture.
 *
 * `land` and `sky` are the usual size of an error (root mean square). `skyGrain` is
 * the average difference between neighbours in the sky, which should be smooth.
 */
export function scores({ width, clear, isSky }, result) {
  const sums = { land: 0, sky: 0, grain: 0 };
  const counts = { land: 0, sky: 0 };
  for (let index = 0; index < isSky.length; index++) {
    const area = isSky[index] ? "sky" : "land";
    counts[area]++;
    for (let i = index * 4; i < index * 4 + 3; i++) {
      sums[area] += (result[i] - clear[i]) ** 2 / 3;
      if (isSky[index] && index % width > 0) sums.grain += Math.abs(result[i] - result[i - 4]) / 3;
    }
  }
  return {
    land: Math.sqrt(sums.land / counts.land),
    sky: Math.sqrt(sums.sky / counts.sky),
    skyGrain: sums.grain / counts.sky,
  };
}
