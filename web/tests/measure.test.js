// Tests the picture measurements with values calculated by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { measure } from "../src/images/measure.ts";

/** A grey picture from rows of brightness values. */
function grey(...rows) {
  const data = new Uint8ClampedArray(rows.flat().flatMap((value) => [value, value, value, 255]));
  return { data, width: rows[0].length, height: rows.length };
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should be ${expected}`);
}

test("a flat picture has no contrast, detail or sharpness", () => {
  // A colour whose brightness is not a whole number: 77.183.
  const data = new Uint8ClampedArray(100 * 70 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([13, 101, 123, 255], i);
  const result = measure({ data, width: 100, height: 70 });
  assert.equal(result.contrast, 0);
  assert.equal(result.entropy, 0);
  assert.equal(result.sharpness, 0);
  assert.equal(result.histogram.length, 256);
  assert.equal(result.histogram[77], 7000);
});

test("half black and half white", () => {
  const result = measure(grey([0, 0, 255, 255], [0, 0, 255, 255]));
  near(result.contrast, 127.5);
  near(result.entropy, 1);
  assert.equal(result.histogram[0], 4);
  assert.equal(result.histogram[255], 4);
  // 6 pairs side by side and 4 above each other. Two of the 10 cross the edge.
  near(result.sharpness, (2 * 255) / 10);
});

test("four levels that are equally common have two bits of detail", () => {
  const result = measure(grey([0, 10], [20, 30]));
  near(result.entropy, 2);
  // Average 15, distances 15, 5, 5 and 15.
  near(result.contrast, Math.sqrt(125));
  // Side by side 10 and 10, above each other 20 and 20.
  near(result.sharpness, 15);
});

test("a higher edge is sharper, in rows and in columns", () => {
  near(measure(grey([0, 0, 100, 100])).sharpness, 100 / 3);
  near(measure(grey([0, 0, 40, 40])).sharpness, 40 / 3);
  near(measure(grey([100], [100], [0])).sharpness, 50); // one column
});

test("one pixel gives zeros, not NaN", () => {
  const result = measure(grey([200]));
  assert.equal(result.contrast, 0);
  assert.equal(result.entropy, 0);
  assert.equal(result.sharpness, 0);
  assert.equal(result.histogram[200], 1);
});

test("green counts most and blue least, and transparency is ignored", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 0, 0, 0, 255, 9]);
  const { histogram } = measure({ data, width: 3, height: 1 });
  assert.equal(histogram[76], 1); // 0.299 × 255 = 76.2
  assert.equal(histogram[150], 1); // 0.587 × 255 = 149.7
  assert.equal(histogram[29], 1); // 0.114 × 255 = 29.1
});
