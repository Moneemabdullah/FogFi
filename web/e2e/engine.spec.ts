import { expect, test, type Page } from "@playwright/test";
import { collectErrors } from "./helpers";

type Step = { scene: "foggy" | "dark"; continues?: boolean; mode?: string };

/** Sends frames through one FogEngine and returns the brightness of each result. */
function process(page: Page, steps: Step[]) {
  return page.evaluate(async (steps) => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { FogEngine } = await load("/src/engine/FogEngine.ts");
    const { DEFAULT_SETTINGS } = await load("/src/settings.ts");
    const { ESTIMATION_SIDE } = await load("/src/engine/modes.ts");

    // Larger than the balanced mode's copy, so all three modes work differently.
    const width = ESTIMATION_SIDE.balanced * 2;
    const height = width / 2;
    const picture = (scene: string) => {
      const image = new ImageData(width, height);
      for (let i = 0; i < width * height; i++) {
        const fog = 1 - (0.9 * Math.floor(i / width)) / height;
        const detail = ((i % width) * 13 + Math.floor(i / width) * 7) % 90;
        const value = scene === "dark" ? 60 : detail * (1 - fog) + 215 * fog;
        image.data.set([value, value, value + 10, 255], i * 4);
      }
      return image;
    };

    const engine = new FogEngine();
    const results: { sum: number; milliseconds: number }[] = [];
    for (const { scene, continues, mode } of steps) {
      const settings = { ...DEFAULT_SETTINGS, clahe: false, mode: mode ?? "balanced" };
      const { image, milliseconds } = await engine.process(
        picture(scene),
        settings,
        { continues },
      );
      const sum = (image.data as Uint8ClampedArray).reduce((a, b) => a + b, 0);
      results.push({ sum, milliseconds });
    }
    engine.dispose();
    return results;
  }, steps);
}

test("every processing mode reaches the engine", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/");
  const results = await process(page, [
    { scene: "foggy", mode: "fast" },
    { scene: "foggy", mode: "balanced" },
    { scene: "foggy", mode: "quality" },
  ]);
  expect(new Set(results.map(({ sum }) => sum)).size).toBe(3);
  expect(errors).toEqual([]);
});

test("only frames that continue a video depend on earlier frames", async ({ page }) => {
  await page.goto("/");
  const [first, , continued, , single] = await process(page, [
    { scene: "foggy" },
    { scene: "dark" },
    { scene: "foggy", continues: true },
    { scene: "dark" },
    { scene: "foggy" },
  ]);
  expect(continued.sum).not.toBe(first.sum);
  expect(single.sum).toBe(first.sum);
});
