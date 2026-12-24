// Draws the PNG icons from public/icon.svg with the installed Google Chrome.
// Run it after changing the SVG: `node pwa/make-icons.js` in the web folder.

import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const file = (path) => new URL(`../public/${path}`, import.meta.url);
const svg = readFileSync(file("icon.svg"), "utf8");
const background = "#0a1628";

const browser = await chromium.launch({ channel: "chrome" });

/** `scale` below 1 leaves a border in the background colour. */
async function draw(name, size, scale = 1) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const filled = scale < 1;
  await page.setContent(`
    <style>
      body { margin: 0; ${filled ? `background: ${background};` : ""} }
      svg { display: block; width: 100vw; height: 100vh; transform: scale(${scale}); }
    </style>${svg}`);
  await page.screenshot({ path: file(`icons/${name}.png`).pathname, omitBackground: !filled });
  await page.close();
}

await draw("icon-192", 192);
await draw("icon-512", 512);
// Android cuts this one into a circle or another shape. Only the middle 80 % is
// always visible, so the drawing is smaller and the background fills the square.
await draw("icon-maskable-512", 512, 0.9);
// iPhones round the corners themselves and show transparent pixels as black.
await draw("apple-touch-icon", 180, 0.9);
await browser.close();
