import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoSidewaysScroll } from "./helpers";

const startHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: /^Remove fog from/ });

test("every screen fits, with Settings and About open too", async ({ page }, info) => {
  const errors = collectErrors(page);
  for (const screen of ["", "image", "video", "camera"]) {
    await page.goto(`/#/${screen}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: info.outputPath(`${screen || "start"}.png`) });
    for (const name of ["Settings", "About"]) {
      await page.getByRole("button", { name }).click();
      await expect(page.getByRole("complementary", { name })).toBeVisible();
      await expectNoSidewaysScroll(page);
      await page.screenshot({ path: info.outputPath(`${screen || "start"}-${name}.png`) });
    }
    await page.keyboard.press("Escape");
  }
  expect(errors).toEqual([]);
});

test("the start screen and a photo need no scrolling", async ({ page }, info) => {
  const phone = [[375, 667], [360, 640], [667, 375]];
  const sizes = info.project.name === "phone" ? phone : [[768, 1024], [1280, 640], [1920, 1080]];
  const scrolling = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("html, main, .controls")]
        .filter((element) => element.scrollHeight > element.clientHeight + 1)
        .map((element) => `${element.className || element.tagName} ${element.scrollHeight}`),
    );
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.goto("/#/");
    await expect(page.getByRole("button", { name: "Live camera" })).toBeInViewport({ ratio: 1 });
    expect(await scrolling(), `start ${width}x${height}`).toEqual([]);
    await page.getByRole("button", { name: "Try this example" }).click();
    await expect(page.getByRole("button", { name: "Download PNG" })).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Download PNG" })).toBeInViewport({ ratio: 1 });
    expect(await scrolling(), `photo ${width}x${height}`).toEqual([]);
    await page.screenshot({ path: info.outputPath(`photo-${width}x${height}.png`) });
  }
});

test("search engines can read the page without running it", async ({ page, request }) => {
  const html = await (await request.get("/")).text();
  await page.goto("/");
  await expect(startHeading(page)).toBeVisible();
  const [before, after, data] = await page.evaluate((source) => {
    const texts = (root: ParentNode) =>
      [...root.querySelectorAll(".start-text > *, .uses li > *")].map((element) =>
        element.textContent!.replace(/\s+/g, " ").trim(),
      );
    const saved = new DOMParser().parseFromString(source, "text/html");
    const json = saved.querySelector('script[type="application/ld+json"]')!.textContent!;
    return [texts(saved), texts(document), JSON.parse(json)] as const;
  }, html);
  expect(before).toHaveLength(8);
  expect(before).toEqual(after);
  expect(data["@type"]).toBe("WebApplication");
  expect(await (await request.get("/robots.txt")).text()).toContain("Sitemap:");
  expect(await (await request.get("/sitemap.xml")).text()).toContain("<loc>");
  expect((await request.get("/social.jpg")).headers()["content-type"]).toBe("image/jpeg");
});

test("the example opens with the fog removed, and Back returns", async ({ page }, info) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try this example" }).click();
  await expect(page).toHaveTitle("Image · FogFi");
  await expect(page.getByRole("status")).toHaveText("Done.", { timeout: 60_000 });
  // The result is what people came for, so it is visible without scrolling. The slider
  // shows half of it.
  await expect(page.getByRole("img", { name: "Enhanced photo" })).toBeInViewport({ ratio: 0.45 });
  await page.screenshot({ path: info.outputPath("example.png") });
  await page.goBack();
  await expect(startHeading(page)).toBeVisible();
});

test("one button opens photos and videos, even without a file type", async ({ page }) => {
  for (const [name, mimeType, title, error] of [
    ["notes.txt", "text/plain", "Image", "not a JPG, PNG or WebP photo"],
    ["clip.mp4", "video/mp4", "Video", "cannot open the video"],
    ["clip.mkv", "", "Video", "cannot open the video"],
  ]) {
    await page.goto("/#/");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Choose a photo or video" }).click();
    await (await chooser).setFiles({ name, mimeType, buffer: Buffer.from("no picture") });
    await expect(page).toHaveTitle(`${title} · FogFi`);
    await expect(page.getByRole("alert")).toContainText(error);
  }
});

test("a video dropped on the photo screen opens the video screen", async ({ page }) => {
  await page.goto("/#/image");
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["no video"], "clip.mp4", { type: "video/mp4" }));
    return transfer;
  });
  await page.dispatchEvent("header", "drop", { dataTransfer });
  await expect(page).toHaveTitle("Video · FogFi");
  await expect(page.getByRole("alert")).toContainText("cannot open the video");
});

test("the camera starts with one click, but not when going back", async ({ page }) => {
  await page.addInitScript(() => {
    const counts = Object.assign(window, { requests: 0 });
    navigator.mediaDevices.getUserMedia = async () => {
      counts.requests++;
      throw new DOMException("test", "NotAllowedError");
    };
  });
  const requests = () => page.evaluate(() => (window as unknown as { requests: number }).requests);
  await page.goto("/");
  await page.getByRole("button", { name: "Live camera" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  const first = await requests();
  expect(first).toBeGreaterThan(0);
  await page.goBack();
  await expect(startHeading(page)).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("button", { name: "Start camera" })).toBeVisible();
  expect(await requests()).toBe(first);
});

test("the keyboard moves into a panel and back", async ({ page }) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: "Settings" });
  await button.press("Enter");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeFocused();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await expect(page.getByRole("complementary")).toHaveCount(0);
});

test("old and unknown addresses still work", async ({ page }) => {
  await page.goto("/#/nowhere");
  await expect(startHeading(page)).toBeVisible();
  await page.goto("/#/settings");
  await expect(page.getByRole("complementary", { name: "Settings" })).toBeVisible();
  await page.goto("/#/about");
  await expect(page.getByTestId("engine-version")).toHaveText(/^\d+\.\d+\.\d+$/);
});

test("settings are remembered and can be reset", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByRole("radio", { name: "Fast" }).check();
  await page.getByRole("slider", { name: "Strength" }).fill("0.5");
  await page.getByRole("checkbox", { name: /Sharpen/ }).check();
  await page.getByRole("checkbox", { name: /strength automatically/ }).check();
  await expect(page.getByRole("slider", { name: "Strength" })).toBeDisabled();
  await expect(page.getByRole("slider", { name: "Contrast limit" })).toBeDisabled();

  await page.reload();
  await expect(page.getByRole("radio", { name: "Fast" })).toBeChecked();
  await expect(page.getByRole("slider", { name: "Strength" })).toHaveValue("0.5");
  await expect(page.getByRole("checkbox", { name: /CLAHE/ })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Sharpen/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /strength automatically/ })).toBeChecked();

  await page.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(page.getByRole("radio", { name: "Balanced" })).toBeChecked();
  await expect(page.getByRole("slider", { name: "Strength" })).toHaveValue("0.85");
  await expect(page.getByRole("checkbox", { name: /Sharpen/ })).not.toBeChecked();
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
