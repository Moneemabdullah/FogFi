import { expect, test } from "@playwright/test";
import { collectErrors, expectNoSidewaysScroll } from "./helpers";

test("every page opens from the menu, fits the screen and has no errors", async ({
  page,
}, info) => {
  const errors = collectErrors(page);
  await page.goto("/");
  const links = page.getByRole("navigation").getByRole("link");
  const titles = await links.allTextContents();
  expect(titles).toContain("Settings");

  for (const title of titles) {
    await links.getByText(title, { exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(links.getByText(title, { exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expectNoSidewaysScroll(page);
    const name = title.toLowerCase().replaceAll(" ", "-");
    await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  }
  expect(errors).toEqual([]);
});

test("every tool opens from the home page", async ({ page }) => {
  for (const title of ["Image", "Video", "Live Camera"]) {
    await page.goto("/#/");
    await page.getByRole("region", { name: "Tools" }).getByRole("link", { name: title }).click();
    await expect(page).toHaveTitle(`${title} · FogFi`);
  }
});

test("the Back button returns to the previous page", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByRole("link", { name: "About" }).click();
  await expect(page).toHaveTitle("About · FogFi");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("an unknown address shows the home page", async ({ page }) => {
  await page.goto("/#/nowhere");
  await expect(page.getByRole("heading", { level: 1, name: "FogFi" })).toBeVisible();
});

test("the About page shows the Rust engine's version", async ({ page }) => {
  await page.goto("/#/about");
  await expect(page.getByTestId("engine-version")).toHaveText(/^\d+\.\d+\.\d+$/);
});

test("settings are remembered and can be reset", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByRole("radio", { name: "Fast" }).check();
  await page.getByRole("slider", { name: "Strength" }).fill("0.5");
  await page.getByRole("checkbox", { name: /CLAHE/ }).uncheck();
  await expect(page.getByRole("slider", { name: "Contrast limit" })).toBeDisabled();

  await page.reload();
  await expect(page.getByRole("radio", { name: "Fast" })).toBeChecked();
  await expect(page.getByRole("slider", { name: "Strength" })).toHaveValue("0.5");
  await expect(page.getByRole("checkbox", { name: /CLAHE/ })).not.toBeChecked();

  await page.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(page.getByRole("radio", { name: "Balanced" })).toBeChecked();
  await expect(page.getByRole("slider", { name: "Strength" })).toHaveValue("0.85");
});

test("damaged saved settings do not break the app", async ({ page }) => {
  for (const saved of ["not json", "null", '{"omega":"x","darkKernel":4,"mode":"warp"}']) {
    await page.addInitScript((value) => localStorage.setItem("fogfi-settings", value), saved);
    await page.goto("/#/settings");
    await page.reload();
    await expect(page.getByRole("radio", { name: "Balanced" })).toBeChecked();
    await expect(page.getByRole("slider", { name: "Fog window" })).toHaveValue("15");
  }
});

// Uses the worker through the real module, to reach cases that no screen can cause.
test("the worker removes fog, reports errors and can be closed", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { FogEngine } = await load("/src/engine/FogEngine.ts");
    const { DEFAULT_SETTINGS } = await load("/src/settings.ts");
    const frame = () => {
      const image = new ImageData(64, 48);
      for (let i = 0; i < image.data.length; i++) {
        image.data[i] = i % 4 === 3 ? 255 : 120 + ((i * 7) % 90);
      }
      return image;
    };
    const message = (promise: Promise<unknown>) =>
      promise.then(
        () => "no error",
        (error: Error) => error.message,
      );

    const engine = new FogEngine();
    const before = frame().data;
    const { image, milliseconds } = await engine.process(frame(), DEFAULT_SETTINGS);
    const invalid = await message(
      engine.process(frame(), { ...DEFAULT_SETTINGS, omega: 5 }),
    );
    const afterError = await message(engine.process(frame(), DEFAULT_SETTINGS));
    const unfinished = message(engine.process(frame(), DEFAULT_SETTINGS));
    engine.dispose();
    return {
      size: [image.width, image.height],
      changed: before.some((value, i) => value !== image.data[i]),
      milliseconds,
      invalid,
      afterError,
      unfinished: await unfinished,
      closed: await message(engine.process(frame(), DEFAULT_SETTINGS)),
    };
  });
  expect(result.size).toEqual([64, 48]);
  expect(result.changed).toBe(true);
  expect(result.milliseconds).toBeGreaterThan(0);
  expect(result.invalid).toContain("omega must be from 0 to 1");
  expect(result.afterError).toBe("no error");
  expect(result.unfinished).toContain("closed");
  expect(result.closed).toContain("closed");
});
