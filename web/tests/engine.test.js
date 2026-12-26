// Tests the compiled WebAssembly engine through its JavaScript interface.
// Run with `npm test`, which rebuilds the engine first.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SCENES, makeScene, scores } from "../bench/scenes.js";
import {
  FogSettings,
  VideoFogRemover,
  engineVersion,
  initSync,
  removeFog,
} from "../src/wasm/fogfi_engine.js";

const file = new URL("../src/wasm/fogfi_engine_bg.wasm", import.meta.url);
const { memory } = initSync({ module: readFileSync(file) });

const WIDTH = 160;
const HEIGHT = 120;

/** Creates RGBA pixels from a function that returns [red, green, blue]. */
function picture(width, height, color) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    pixels.set([...color(i % width, Math.floor(i / width)), 255], i * 4);
  }
  return pixels;
}

const COLORS = [
  [200, 60, 5],
  [10, 130, 40],
  [5, 50, 160],
  [150, 140, 8],
];
const clearColor = (x, y) =>
  COLORS[(Math.floor(x / 12) + 3 * Math.floor(y / 10)) % 4];
const clear = picture(WIDTH, HEIGHT, clearColor);

// Fog model: I = J * t + A * (1 - t), with the thickest fog at the top.
const foggy = picture(WIDTH, HEIGHT, (x, y) => {
  const t = (0.95 * y) / HEIGHT;
  return clearColor(x, y).map((value) => value * t + 220 * (1 - t));
});

function meanSquaredError(a, b) {
  return a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0) / a.length;
}

/**
 * Compares pixels. Do not use `assert.deepEqual` for this: if it fails, it lists
 * every difference, which takes more than 10 GB of memory for a whole picture.
 */
const samePixels = (a, b) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/** Settings that suit the small test picture, plus the given changes. */
function settings(changes = {}) {
  return Object.assign(new FogSettings(), {
    darkKernel: 9,
    guidedRadius: 16,
    ...changes,
  });
}

test("reports a version", () => {
  assert.match(engineVersion(), /^\d+\.\d+\.\d+$/);
});

test("offers the documented defaults", () => {
  const defaults = new FogSettings();
  assert.ok(Math.abs(defaults.omega - 0.85) < 1e-6);
  assert.equal(defaults.minTransmission, 0.25);
  assert.equal(defaults.darkKernel, 15);
  assert.equal(defaults.guidedRadius, 60);
  assert.equal(defaults.claheClip, 2);
  assert.equal(defaults.estimationSide, 0);
});

test("removes fog and leaves the input unchanged", () => {
  const input = foggy.slice();
  const result = removeFog(input, WIDTH, HEIGHT, settings({ claheClip: undefined }));

  assert.ok(result instanceof Uint8ClampedArray);
  assert.equal(result.length, input.length);
  assert.ok(samePixels(input, foggy), "the input was changed");
  const before = meanSquaredError(foggy, clear);
  const after = meanSquaredError(result, clear);
  // Not quite half: blue blocks behind nearly solid fog look like a pale blue sky.
  assert.ok(after < before * 0.55, `error ${before} -> ${after}`);
});

// The same scenes as in `npm run quality`, with limits for what must not get worse.
test("the sky stays clean while the fog is removed from the land", () => {
  for (const name of Object.keys(SCENES)) {
    const scene = makeScene(name, 640, 480);
    const before = scores(scene, scene.foggy);
    for (const claheClip of [undefined, 2]) {
      for (const estimationSide of [0, 192, 320]) {
        const options = Object.assign(new FogSettings(), { claheClip, estimationSide });
        const after = scores(scene, removeFog(scene.foggy, 640, 480, options));
        const label = `${name}, CLAHE ${claheClip}, side ${estimationSide}`;
        // In dense fog everywhere, a sky cannot be told from fog that hides something.
        if (name !== "dense fog") {
          assert.ok(after.sky < 5, `${label}: sky error ${after.sky}`);
          assert.ok(after.skyGrain < before.skyGrain * 1.5, `${label}: grain ${after.skyGrain}`);
        }
        if (before.land > 10) {
          assert.ok(after.land < before.land * 0.75, `${label}: land error ${after.land}`);
        }
      }
    }
  }
});

test("every setting reaches the engine", () => {
  const run = (changes) => removeFog(foggy, WIDTH, HEIGHT, settings(changes));
  const normal = run({});
  for (const change of [
    { omega: 0.5 },
    { minTransmission: 0.6 },
    { darkKernel: 21 },
    { guidedRadius: 4 },
    { claheClip: 4 },
    { claheClip: undefined },
    { estimationSide: 40 },
    { liveSide: 100 },
  ]) {
    assert.ok(!samePixels(run(change), normal), JSON.stringify(change));
  }
});

test("throws readable errors and keeps working afterwards", () => {
  const cases = [
    [foggy, WIDTH, HEIGHT + 1, {}, /expected 77440 bytes, got 76800/],
    [new Uint8ClampedArray(0), 0, 0, {}, /invalid image size: 0 x 0/],
    // 65536 x 65536 x 4 does not fit into WebAssembly's 32-bit numbers.
    [new Uint8ClampedArray(0), 65536, 65536, {}, /invalid image size/],
    [foggy, WIDTH, HEIGHT, { omega: 2 }, /omega must be from 0 to 1/],
    [foggy, WIDTH, HEIGHT, { omega: NaN }, /omega must be from 0 to 1/],
    [foggy, WIDTH, HEIGHT, { minTransmission: 0 }, /minimum transmission/],
    [foggy, WIDTH, HEIGHT, { darkKernel: 4 }, /kernel must be odd/],
    [foggy, WIDTH, HEIGHT, { guidedRadius: 0 }, /radius must be at least 1/],
    [foggy, WIDTH, HEIGHT, { claheClip: 0.5 }, /clip limit must be at least 1/],
    // Windows shrink with the smaller copy, which must not hide a wrong value.
    [foggy, WIDTH, HEIGHT, { darkKernel: 4, estimationSide: 40 }, /kernel must be odd/],
    [foggy, WIDTH, HEIGHT, { guidedRadius: 0, estimationSide: 40 }, /at least 1/],
  ];
  const video = new VideoFogRemover();
  for (const [pixels, width, height, changes, message] of cases) {
    const expected = { name: "Error", message };
    const invalid = settings(changes);
    assert.throws(() => removeFog(pixels, width, height, invalid), expected);
    assert.throws(() => video.process(pixels, width, height, invalid), expected);
  }
  assert.equal(video.process(foggy, WIDTH, HEIGHT, settings()).length, foggy.length);
  assert.equal(removeFog(foggy, WIDTH, HEIGHT, settings()).length, foggy.length);
});

test("estimating on a smaller copy gives nearly the same result", () => {
  const run = (estimationSide) =>
    removeFog(foggy, WIDTH, HEIGHT, settings({ claheClip: undefined, estimationSide }));
  const full = run(0);
  const change = meanSquaredError(full, foggy);
  for (const side of [120, 80, 40]) {
    const difference = meanSquaredError(run(side), full);
    assert.ok(difference < change * 0.03, `side ${side}: ${difference} of ${change}`);
  }
  assert.ok(samePixels(run(WIDTH), full), "nothing to shrink");
});

test("works for tiny, thin and very wide images with every estimation side", () => {
  // Lengths above 65535 multiplied with each other do not fit into 32 bits.
  for (const [width, height] of [[1, 1], [2, 3], [1, 50], [50, 1], [70000, 2]]) {
    const pixels = picture(width, height, () => [90, 120, 150]);
    for (const estimationSide of [0, 1, 2, 7, 49, 69000, 2 ** 32 - 1]) {
      const result = removeFog(
        pixels,
        width,
        height,
        settings({ claheClip: undefined, estimationSide }),
      );
      // A plain image must stay plain and keep its colour: it is all "fog".
      assert.equal(result.length, pixels.length);
      assert.ok(
        result.every((value, i) => Math.abs(value - pixels[i]) <= 1),
        `${width} x ${height}, side ${estimationSide}`,
      );
    }
  }
});

test("a video changes the fog colour slowly until reset", () => {
  const video = new VideoFogRemover();
  const options = settings({ claheClip: undefined, estimationSide: 80 });
  const next = () => video.process(foggy, WIDTH, HEIGHT, options);
  const single = removeFog(foggy, WIDTH, HEIGHT, options);
  assert.ok(samePixels(next(), single), "the first frame has nothing before it");

  // A darker scene pulls the remembered fog colour away from the right one.
  const dark = picture(WIDTH, HEIGHT, () => [60, 60, 60]);
  for (let i = 0; i < 10; i++) video.process(dark, WIDTH, HEIGHT, options);
  const errors = Array.from({ length: 40 }, () => meanSquaredError(next(), single));
  assert.ok(errors[0] > 10, `no smoothing: ${errors[0]}`);
  assert.ok(errors[10] < errors[0] / 2, "comes closer with every frame");
  assert.ok(errors[39] < 1, `arrives in the end: ${errors[39]}`);

  video.process(dark, WIDTH, HEIGHT, options);
  video.reset();
  assert.ok(samePixels(next(), single), "reset forgets the earlier frames");
  video.process(dark, WIDTH, HEIGHT, options);
  assert.ok(
    samePixels(removeFog(foggy, WIDTH, HEIGHT, options), single),
    "single images do not depend on a video",
  );
});

// A video has thousands of frames, so even a small leak would crash the page.
test("memory does not grow from frame to frame", () => {
  const video = new VideoFogRemover();
  const small = settings({ estimationSide: 80 });
  const full = settings();
  const run = (count) => {
    for (let i = 0; i < count; i++) {
      removeFog(foggy, WIDTH, HEIGHT, full);
      video.process(foggy, WIDTH, HEIGHT, small);
      if (i % 10 === 0) video.reset();
    }
    return memory.buffer.byteLength;
  };
  const warm = run(5);
  assert.equal(run(200), warm);
});
