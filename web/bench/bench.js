// Prints how long the engine needs for one frame. Close other programs first.
//
//   npm run bench                in Node.js
//   npm run bench -- --chrome    in the installed Google Chrome
//
// Needs Node.js 22.18 or newer, which can import the TypeScript file below.

import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { ESTIMATION_SIDE, LIVE_SIDE } from "../src/engine/modes.ts";
import * as engine from "../src/wasm/fogfi_engine.js";
import { measure } from "./measure.js";

const SIZES = [
  [640, 360],
  [960, 540],
  [1280, 720],
];
const RUNS = 60;

function inNode() {
  const file = new URL("../src/wasm/fogfi_engine_bg.wasm", import.meta.url);
  engine.initSync({ module: readFileSync(file) });
  return measure(engine, SIZES, ESTIMATION_SIDE, LIVE_SIDE, RUNS);
}

async function inChrome() {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    // Answers the page's requests with files from this folder, without a server.
    const web = fileURLToPath(new URL("..", import.meta.url));
    await page.route("http://bench.test/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: "" });
      return route.fulfill({ path: web + path });
    });
    await page.goto("http://bench.test/");
    console.log(`Chrome ${browser.version()}`);
    return await page.evaluate(
      async ([sizes, modes, liveSide, runs]) => {
        const engine = await import("/src/wasm/fogfi_engine.js");
        const { measure } = await import("/bench/measure.js");
        await engine.default();
        return measure(engine, sizes, modes, liveSide, runs);
      },
      [SIZES, ESTIMATION_SIDE, LIVE_SIDE, RUNS],
    );
  } finally {
    await browser.close();
  }
}

console.log(`${cpus()[0].model}, Node.js ${process.version}, ${RUNS} runs each`);
console.table(process.argv.includes("--chrome") ? await inChrome() : inNode());
