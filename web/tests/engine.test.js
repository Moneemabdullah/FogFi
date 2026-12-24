// Tests the compiled WebAssembly engine through its JavaScript interface.
// Run with `npm test`, which rebuilds the engine first.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  FogSettings,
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
});

test("removes fog and leaves the input unchanged", () => {
  const input = foggy.slice();
  const result = removeFog(input, WIDTH, HEIGHT, settings({ claheClip: undefined }));

  assert.ok(result instanceof Uint8ClampedArray);
  assert.equal(result.length, input.length);
  assert.deepEqual(input, foggy);
  const before = meanSquaredError(foggy, clear);
  const after = meanSquaredError(result, clear);
  assert.ok(after < before / 2, `error ${before} -> ${after}`);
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
  ]) {
    assert.notDeepEqual(run(change), normal, JSON.stringify(change));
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
  ];
  for (const [pixels, width, height, changes, message] of cases) {
    assert.throws(() => removeFog(pixels, width, height, settings(changes)), {
      name: "Error",
      message,
    });
  }
  assert.equal(removeFog(foggy, WIDTH, HEIGHT, settings()).length, foggy.length);
});

// A video has thousands of frames, so even a small leak would crash the page.
test("memory does not grow from frame to frame", () => {
  const reused = settings();
  const run = (count) => {
    for (let i = 0; i < count; i++) removeFog(foggy, WIDTH, HEIGHT, reused);
    return memory.buffer.byteLength;
  };
  const warm = run(5);
  assert.equal(run(200), warm);
});
