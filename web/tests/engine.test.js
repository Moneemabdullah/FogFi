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
  explainFog,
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
  assert.equal(defaults.autoStrength, false);
  assert.equal(defaults.minTransmission, 0.25);
  assert.equal(defaults.darkKernel, 15);
  assert.equal(defaults.guidedRadius, 60);
  assert.equal(defaults.claheClip, 2);
  assert.equal(defaults.sharpen, true);
  assert.equal(defaults.estimationSide, 0);
});

test("removes fog and leaves the input unchanged", () => {
  const input = foggy.slice();
  const result = removeFog(input, WIDTH, HEIGHT, settings({ claheClip: undefined, sharpen: false }));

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
    for (const [claheClip, sharpen] of [[undefined, false], [undefined, true], [2, false], [2, true]]) {
      for (const estimationSide of [0, 192, 320]) {
        const options = Object.assign(new FogSettings(), { claheClip, sharpen, estimationSide });
        const after = scores(scene, removeFog(scene.foggy, 640, 480, options));
        const label = `${name}, CLAHE ${claheClip}, sharpen ${sharpen}, side ${estimationSide}`;
        // In dense fog everywhere, a sky cannot be told from fog that hides something.
        // A deep blue sky gets too dark: a known limit.
        if (name !== "dense fog" && name !== "clear day, blue sky") {
          assert.ok(after.sky < 5, `${label}: sky error ${after.sky}`);
          // Only the sharpening removes noise, so contrast alone shows a little more.
          const limit = claheClip && !sharpen ? 1.65 : 1.5;
          assert.ok(after.skyGrain < before.skyGrain * limit, `${label}: grain ${after.skyGrain}`);
        }
        // CLAHE changes the contrast more than a light haze does.
        if (before.land > 10 && !(name === "light haze" && claheClip)) {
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
    { autoStrength: true },
    { minTransmission: 0.6 },
    { darkKernel: 21 },
    { guidedRadius: 4 },
    { claheClip: 4 },
    { claheClip: undefined },
    { sharpen: false },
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
    removeFog(foggy, WIDTH, HEIGHT, settings({ claheClip: undefined, sharpen: false, estimationSide }));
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
        settings({ claheClip: undefined, sharpen: false, estimationSide }),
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
  const options = settings({ claheClip: undefined, sharpen: false, estimationSide: 80 });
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

test("explains every step and ends with the same picture as removeFog", () => {
  for (const change of [
    {},
    { estimationSide: 40 },
    { claheClip: undefined },
    { sharpen: false },
    { autoStrength: true, estimationSide: 80 },
  ]) {
    const label = JSON.stringify(change);
    const options = settings(change);
    const steps = explainFog(foggy, WIDTH, HEIGHT, options);
    assert.ok(samePixels(steps.enhanced, removeFog(foggy, WIDTH, HEIGHT, options)), label);
    const withoutEffects = settings({ ...change, claheClip: undefined, sharpen: false });
    assert.ok(samePixels(steps.clear, removeFog(foggy, WIDTH, HEIGHT, withoutEffects)), label);

    for (const name of ["darkChannel", "roughTransmission", "transmission"]) {
      const map = steps[name];
      assert.ok(map instanceof Uint8ClampedArray, name);
      assert.equal(map.length, foggy.length, name);
      const grey = map.every((value, i) => value === (i % 4 === 3 ? 255 : map[i - (i % 4)]));
      assert.ok(grey, `${name} is grey and opaque`);
      // The fog is thickest at the top.
      const [top, bottom] = [20, HEIGHT - 10].map((y) => map[(y * WIDTH + WIDTH / 2) * 4]);
      const more = name === "darkChannel" ? top - bottom : bottom - top;
      assert.ok(more > 50, `${label}, ${name}: ${top} at the top, ${bottom} at the bottom`);
    }
    assert.ok(!samePixels(steps.roughTransmission, steps.transmission), label);
    assert.equal(steps.light.length, 3);
    // The true fog colour is 220.
    for (const value of steps.light) assert.ok(Math.abs(value - 220) < 25, `light ${value}`);
    if (!change.autoStrength) assert.ok(Math.abs(steps.strength - 0.85) < 1e-6);
    steps.free();
  }
  assert.throws(() => explainFog(foggy, WIDTH, HEIGHT + 1, settings()), /expected 77440 bytes/);
  assert.throws(() => explainFog(foggy, WIDTH, HEIGHT, settings({ omega: 2 })), /omega must be/);
});

test("the automatic strength follows the amount of fog", () => {
  const strength = (name, estimationSide) => {
    const { foggy: pixels } = makeScene(name, 640, 480);
    const options = Object.assign(new FogSettings(), { autoStrength: true, estimationSide });
    const steps = explainFog(pixels, 640, 480, options);
    const result = steps.strength;
    steps.free();
    return result;
  };
  for (const side of [0, 192, 320]) {
    for (const [name, low, high] of [
      ["clear day, white sky", 0, 0.35],
      ["clear day, blue sky", 0, 0.5],
      ["light haze", 0.5, 0.85],
      ["light fog, grey sky", 0.85, 0.9],
      ["dense fog", 0.85, 0.9],
    ]) {
      const found = strength(name, side);
      assert.ok(found >= low && found <= high + 1e-6, `${name}, side ${side}: ${found}`);
    }
  }
});

test("the automatic strength ignores omega, and the fixed one does not", () => {
  const run = (changes) => removeFog(foggy, WIDTH, HEIGHT, settings(changes));
  const automatic = run({ autoStrength: true });
  assert.ok(samePixels(run({ autoStrength: true, omega: 0.1 }), automatic));
  assert.ok(samePixels(run({ autoStrength: true, omega: NaN }), automatic));
  assert.throws(() => run({ omega: NaN }), /omega must be from 0 to 1/);
});

test("a video reports its strength and changes the automatic one slowly", () => {
  const video = new VideoFogRemover();
  const process = (pixels, changes) => {
    video.process(pixels, WIDTH, HEIGHT, settings({ estimationSide: 80, ...changes }));
    return video.strength;
  };
  const automatic = { autoStrength: true };
  assert.equal(video.strength, undefined);
  assert.ok(Math.abs(process(foggy, { omega: 0.4 }) - 0.4) < 1e-6);
  assert.ok(Math.abs(process(foggy, { omega: 0.7 }) - 0.7) < 1e-6, "a fixed one changes at once");

  video.reset();
  assert.equal(video.strength, undefined);
  const first = process(foggy, automatic);
  assert.ok(first > 0.8, `foggy: ${first}`);
  const second = process(clear, automatic);
  assert.ok(second < first && second > first * 0.8, `${first} -> ${second}`);
  assert.throws(() => process(clear, { ...automatic, minTransmission: 0 }));
  assert.equal(video.strength, second, "a failed frame changes nothing");
  for (let i = 0; i < 60; i++) process(clear, automatic);
  const last = video.strength;
  video.reset();
  assert.ok(Math.abs(process(clear, automatic) - last) < 0.01, "arrives in the end");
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
      explainFog(foggy, WIDTH, HEIGHT, small).free();
      if (i % 10 === 0) video.reset();
    }
    return memory.buffer.byteLength;
  };
  const warm = run(5);
  assert.equal(run(200), warm);
});
