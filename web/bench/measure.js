// Measures the engine. The same code runs in Node.js and in Chrome.

const WARM_UP = 10; // the first runs are slower: the browser still optimizes the code

/** A generated foggy scene: coloured blocks and fine grain, thickest fog at the top. */
function foggyPicture(width, height) {
  const colors = [[200, 60, 5], [10, 130, 40], [5, 50, 160], [150, 140, 8]];
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const clear = 0.1 + (0.85 * y) / height; // share of light that passes the fog
    for (let x = 0; x < width; x++) {
      const color = colors[(Math.floor(x / 24) + 3 * Math.floor(y / 20)) % 4];
      const grain = ((x * 31 + y * 17) % 23) - 11;
      const scene = color.map((value) => (value + grain) * clear + 215 * (1 - clear));
      pixels.set([...scene, 255], (y * width + x) * 4);
    }
  }
  return pixels;
}

/**
 * Times every size in every mode, with the default settings.
 * `modes` maps a mode's name to its estimation side. "live" is the time for a camera
 * frame, "best" for a photo or a frame of a video file.
 */
export function measure({ FogSettings, VideoFogRemover }, sizes, modes, liveSide, runs) {
  const results = [];
  const remover = new VideoFogRemover();
  const settings = new FogSettings();
  for (const [width, height] of sizes) {
    const pixels = foggyPicture(width, height);
    for (const [mode, side] of Object.entries(modes)) {
      settings.estimationSide = side;
      const row = { size: `${width}x${height}`, mode };
      for (const [name, live] of [["live", liveSide], ["best", 0]]) {
        settings.liveSide = live;
        remover.reset();
        const times = [];
        for (let i = 0; i < WARM_UP + runs; i++) {
          const start = performance.now();
          remover.process(pixels, width, height, settings);
          if (i >= WARM_UP) times.push(performance.now() - start);
        }
        times.sort((a, b) => a - b);
        row[`${name}: median ms`] = Number(times[Math.floor(runs / 2)].toFixed(1));
        row[`${name}: worst ms`] = Number(times[runs - 1].toFixed(1));
      }
      results.push(row);
    }
  }
  return results;
}
