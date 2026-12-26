// Prints how close the engine comes to the true picture. Run it before and after
// changing the engine: a change that helps one scene can harm another.
//
//   npm run quality
//
// Real fog has no true picture to compare with, so the scenes are generated: a clear
// landscape, fog added with the fog model, and camera noise. The scores cannot tell
// whether a real photo looks good. Look at some as well.

import { readFileSync } from "node:fs";
import { ESTIMATION_SIDE } from "../src/engine/modes.ts";
import * as engine from "../src/wasm/fogfi_engine.js";
import { SCENES, makeScene, scores } from "./scenes.js";

const file = new URL("../src/wasm/fogfi_engine_bg.wasm", import.meta.url);
engine.initSync({ module: readFileSync(file) });

const SIZES = [
  [640, 480],
  [1920, 1440],
];

const round = (value) => Number(value.toFixed(1));

for (const clahe of [false, true]) {
  const rows = [];
  for (const name of Object.keys(SCENES)) {
    for (const [width, height] of SIZES) {
      const scene = makeScene(name, width, height);
      const settings = new engine.FogSettings();
      settings.estimationSide = ESTIMATION_SIDE.balanced;
      if (!clahe) settings.claheClip = undefined;
      const result = engine.removeFog(scene.foggy, width, height, settings);
      const before = scores(scene, scene.foggy);
      const after = scores(scene, result);
      rows.push({
        scene: name,
        width,
        "land error before": round(before.land),
        "land error": round(after.land),
        "sky error": round(after.sky),
        "sky grain": round(after.skyGrain),
      });
    }
  }
  console.log(clahe ? "DCP + CLAHE" : "DCP only", "(0 is best, 255 is worst)");
  console.table(rows);
}
