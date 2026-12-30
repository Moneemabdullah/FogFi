import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoSidewaysScroll, slowEngine } from "./helpers";

type Upload = { name: string; mimeType: string; buffer: Buffer };

/**
 * Draws a hazy scene in the browser and returns it as a file: grey sky, dark
 * hills, and a red square in the top left corner that shows the orientation.
 */
async function photo(
  page: Page,
  name: string,
  width: number,
  height: number,
  { type = "image/jpeg", transparent = false } = {},
): Promise<Upload> {
  const base64 = await page.evaluate(
    async ({ width, height, type, transparent }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "rgb(200 205 210)";
      context.fillRect(0, 0, width, height);
      for (let i = 0; i < 12; i++) {
        context.fillStyle = `rgb(${150 - i * 6} ${158 - i * 5} ${165 - i * 7})`;
        const x = (i * width) / 12;
        const top = height * (0.45 + 0.2 * Math.sin(i));
        context.fillRect(x, top, width / 12 + 1, height);
      }
      context.fillStyle = "rgb(200 60 60)";
      context.fillRect(0, 0, width / 4, height / 4);
      if (transparent) context.clearRect(width / 2, height / 2, width / 2, height / 2);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
      canvas.width = 0;
      const url = await new Promise<string>((done) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result as string);
        reader.readAsDataURL(blob!);
      });
      return url.slice(url.indexOf(",") + 1);
    },
    { width, height, type, transparent },
  );
  return { name, mimeType: type, buffer: Buffer.from(base64, "base64") };
}

/** Marks a JPG as stored sideways, as phones do (EXIF orientation 6). */
function sideways(file: Upload): Upload {
  const exif = Buffer.from(
    "ffe10022" + // EXIF block, 34 bytes long
      "457869660000" + // "Exif"
      "4d4d002a00000008" + // TIFF header
      "0001" + // one entry:
      "0112000300000001" + // orientation, one number
      "00060000" + // 6: turn 90 degrees clockwise
      "00000000",
    "hex",
  );
  const buffer = Buffer.concat([file.buffer.subarray(0, 2), exif, file.buffer.subarray(2)]);
  return { ...file, buffer };
}

const choose = (page: Page, file: Upload) => page.locator("input[type=file]").setInputFiles(file);
const done = async (page: Page) => {
  // The status of an older screen must not count.
  await expect(page.getByRole("heading", { level: 1, name: "Image" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Done.", { timeout: 60_000 });
};
const enhanced = (page: Page) => page.getByRole("img", { name: "Enhanced photo" }).locator("canvas");
const slider = (page: Page) => page.getByRole("slider", { name: "Compare" });

/** The RGBA values of one pixel, at a position from 0 to 1. */
function pixel(page: Page, label: string, x: number, y: number) {
  return page
    .getByRole("img", { name: label })
    .locator("canvas")
    .evaluate(
      (canvas: HTMLCanvasElement, [x, y]) => [
        ...canvas
          .getContext("2d")!
          .getImageData(canvas.width * x, canvas.height * y, 1, 1).data,
      ],
      [x, y],
    );
}

/** Checks the picture on the screen against the engine's own result. */
function matchesEngine(page: Page, effects: { contrast?: boolean; sharpen?: boolean } = {}) {
  return page.evaluate(async (effects) => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { FogEngine } = await load("/src/engine/FogEngine.ts");
    const { DEFAULT_SETTINGS } = await load("/src/settings.ts");
    const [before, after] = [...document.querySelectorAll("canvas")].map((canvas) =>
      canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height),
    );
    const engine = new FogEngine();
    const { image } = await engine.process(before, { ...DEFAULT_SETTINGS, ...effects });
    engine.dispose();
    return after.data.every((value, i) => value === image.data[i]);
  }, effects);
}

/** Counts what the page creates and frees. Call before opening the page. */
async function countResources(page: Page) {
  await page.addInitScript(() => {
    const counts = { workers: 0, urls: 0 };
    Object.assign(window, { counts });
    window.Worker = class extends Worker {
      private running = true;
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        counts.workers++;
      }
      terminate() {
        if (this.running) counts.workers--;
        this.running = false;
        super.terminate();
      }
    };
    const { createObjectURL, revokeObjectURL } = URL;
    const urls = new Set<string>();
    URL.createObjectURL = (object) => {
      const url = createObjectURL.call(URL, object);
      urls.add(url);
      counts.urls = urls.size;
      return url;
    };
    URL.revokeObjectURL = (url) => {
      urls.delete(url);
      counts.urls = urls.size;
      revokeObjectURL.call(URL, url);
    };
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { counts: Record<"workers" | "urls", number> }).counts,
    );
}

let errors: string[];

test.beforeEach(({ page }) => {
  errors = collectErrors(page);
});

test.afterEach(async ({ page }) => {
  await expectNoSidewaysScroll(page);
  expect(errors).toEqual([]);
});

test("removes fog and downloads the result as PNG", async ({ page }, info) => {
  await page.goto("/#/image");
  await page.screenshot({ path: info.outputPath("empty.png"), fullPage: true });

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a photo" }).click();
  await (await chooser).setFiles(await photo(page, "holiday.photo.jpg", 900, 600));
  await done(page);

  await expect(page.getByRole("heading", { name: "holiday.photo.jpg" })).toBeVisible();
  await expect(page.getByTestId("dimensions")).toHaveText("900 × 600 pixels");
  await expect(page.getByTestId("time")).toHaveText(/^[\d.]+ m?s$/);
  expect(await matchesEngine(page)).toBe(true);
  expect(await matchesEngine(page, { contrast: true })).toBe(false);
  await page.screenshot({ path: info.outputPath("result.png"), fullPage: true });

  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG" }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe("holiday.photo-fogfi.png");
  const png = await readFile(await download.path());
  expect(png.toString("latin1", 1, 4)).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([900, 600]);
});

test("the comparison works with mouse, keyboard and touch", async ({ page, hasTouch }) => {
  await page.goto("/#/image");
  await choose(page, await photo(page, "a.jpg", 900, 600));
  await done(page);
  await expect(page.getByText("Original", { exact: true })).toBeVisible();
  await expect(page.getByText("Enhanced", { exact: true })).toBeVisible();

  const picture = page.locator(".compare-picture");
  await picture.scrollIntoViewIfNeeded();
  const box = (await picture.boundingBox())!;
  const middle = box.y + box.height / 2;
  /** Distance from the left edge of the picture to the border, from 0 to 1. */
  const border = async () => {
    const handle = (await page.locator(".compare-handle").boundingBox())!;
    return (handle.x + handle.width / 2 - box.x) / box.width;
  };

  await expect(slider(page)).toHaveValue("50");
  await page.mouse.move(box.x + box.width / 2, middle);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, middle, { steps: 5 });
  await page.mouse.up();
  await expect(slider(page)).toHaveValue("20");
  expect(await border()).toBeCloseTo(0.2, 1);
  await expect(slider(page)).toHaveAttribute("aria-valuetext", "20% original, 80% enhanced");

  await page.keyboard.press("ArrowRight");
  await expect(slider(page)).toHaveValue("21");
  await page.keyboard.press("End");
  await expect(slider(page)).toHaveValue("100");
  await page.keyboard.press("Home");
  await expect(slider(page)).toHaveValue("0");

  if (hasTouch) {
    await page.touchscreen.tap(box.x + box.width * 0.8, middle);
    await expect(slider(page)).toHaveValue(/^(79|80|81)$/);
    // Swipes across the picture. Playwright itself offers only taps.
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: x === undefined ? [] : [{ x: box.x + box.width * x, y: middle }],
      });
    await touch("touchStart", 0.8);
    for (const x of [0.7, 0.6, 0.5, 0.4, 0.3]) await touch("touchMove", x);
    await touch("touchEnd");
    await expect(slider(page)).toHaveValue(/^(29|30|31)$/);
  }
});

test("only the fog is removed until effects are added", async ({ page }) => {
  await page.goto("/#/image");
  await choose(page, await photo(page, "a.jpg", 600, 400));
  await done(page);
  const contrast = page.getByRole("button", { name: "Contrast" });
  const sharpen = page.getByRole("button", { name: "Sharpen" });
  await expect(contrast).toHaveAttribute("aria-pressed", "false");
  await expect(sharpen).toHaveAttribute("aria-pressed", "false");
  expect(await matchesEngine(page)).toBe(true);

  await contrast.click();
  await expect(contrast).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => matchesEngine(page, { contrast: true })).toBe(true);
  await sharpen.click();
  await expect.poll(() => matchesEngine(page, { contrast: true, sharpen: true })).toBe(true);
  await contrast.click();
  await expect.poll(() => matchesEngine(page, { sharpen: true })).toBe(true);
  await sharpen.click();
  await expect.poll(() => matchesEngine(page)).toBe(true);
});

test("changed settings apply to the same photo", async ({ page }) => {
  await page.goto("/#/image");
  await choose(page, await photo(page, "a.jpg", 600, 400));
  await done(page);
  const before = await pixel(page, "Enhanced photo", 0.6, 0.8);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("slider", { name: "Noise protection" }).fill("0.8");
  await expect(page.getByRole("status")).toContainText("Removing fog…");
  await done(page);
  await expect(page.getByRole("heading", { name: "a.jpg" })).toBeVisible();
  expect(await pixel(page, "Enhanced photo", 0.6, 0.8)).not.toEqual(before);
});

test("the strength is adjusted next to the photo", async ({ page }) => {
  const counts = await countResources(page);
  await page.goto("/#/image");
  await choose(page, await photo(page, "a.jpg", 600, 400));
  await done(page);
  const before = await pixel(page, "Enhanced photo", 0.6, 0.8);
  const strength = page.getByRole("slider", { name: "Strength" });
  // Quick steps, as when dragging. Only the last one may count.
  for (const value of ["0.6", "0.4", "0.2", "0"]) await strength.fill(value);
  await done(page);
  const after = await pixel(page, "Enhanced photo", 0.6, 0.8);
  expect(after).not.toEqual(before);
  await expect(page.getByText("0 %", { exact: true })).toBeVisible();
  expect((await counts()).workers).toBe(0);
});

test("the automatic strength shows what was chosen and hands over to the slider", async ({
  page,
}) => {
  await page.goto("/#/image");
  await choose(page, await photo(page, "a.jpg", 600, 400));
  await done(page);
  const strength = page.getByRole("slider", { name: "Strength" });
  const automatic = page.getByRole("checkbox", { name: "Automatic" });
  await expect(automatic).not.toBeChecked();
  await strength.fill("0");
  await done(page);

  await automatic.check();
  await done(page);
  // This photo has fog, so the engine must not keep the 0 from the slider.
  await expect.poll(async () => Number(await strength.inputValue())).toBeGreaterThan(0.2);
  const chosen = await strength.inputValue();

  await automatic.uncheck();
  await done(page);
  await expect(strength).toHaveValue(chosen);

  await automatic.check();
  await done(page);
  await strength.fill("0.3");
  await done(page);
  await expect(automatic).not.toBeChecked();
  await expect(strength).toHaveValue("0.3");
});

test("the newest photo and effects win while an older one is processed", async ({ page }) => {
  const counts = await countResources(page);
  await slowEngine(page, 1000);
  await page.goto("/#/image");
  const large = await photo(page, "large.jpg", 3000, 2400);
  const small = await photo(page, "small.jpg", 300, 200);
  await choose(page, large);
  await expect(page.getByRole("status")).toContainText("Removing fog…");
  await page.getByRole("button", { name: "Sharpen" }).click();
  await expect(page.getByRole("status")).toContainText("Removing fog…");
  await choose(page, small);
  await done(page);
  await expect(page.getByRole("heading", { name: "small.jpg" })).toBeVisible();
  expect(await matchesEngine(page, { sharpen: true })).toBe(true);

  // The engine of the large photo was stopped, so its result can never arrive.
  expect((await counts()).workers).toBe(0);
  await expect(page.getByTestId("dimensions")).toHaveText("300 × 200 pixels");
  await expect(enhanced(page)).toHaveJSProperty("width", 300);

  // Two photos chosen at once: opening the large one takes longer.
  await choose(page, large);
  await choose(page, small);
  await done(page);
  await expect(page.getByRole("heading", { name: "small.jpg" })).toBeVisible();
  expect((await counts()).workers).toBe(0);
});

test("a sideways phone photo is shown upright", async ({ page }) => {
  await page.goto("/#/image");
  await choose(page, sideways(await photo(page, "phone.jpg", 600, 400)));
  await done(page);
  await expect(page.getByTestId("dimensions")).toHaveText("400 × 600 pixels");
  // Turned clockwise, the red corner moves from the top left to the top right.
  const [red, green] = await pixel(page, "Original photo", 0.9, 0.1);
  expect(red - green).toBeGreaterThan(80);
});

for (const type of ["png", "webp"]) {
  test(`transparency of a ${type} survives`, async ({ page }, info) => {
    await page.goto("/#/image");
    const options = { type: `image/${type}`, transparent: true };
    await choose(page, await photo(page, `logo.${type}`, 400, 300, options));
    await done(page);
    await page.screenshot({ path: info.outputPath("transparent.png"), fullPage: true });

    const saving = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download PNG" }).click();
    const png = await readFile(await (await saving).path(), "base64");
    const alpha = await page.evaluate(async (png) => {
      const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const context = new OffscreenCanvas(400, 300).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      return [
        context.getImageData(50, 50, 1, 1).data[3],
        context.getImageData(300, 250, 1, 1).data[3],
      ];
    }, png);
    expect(alpha).toEqual([255, 0]);
  });
}

test("unusable files give a clear message and keep the current photo", async ({ page }, info) => {
  await page.goto("/#/image");
  const good = await photo(page, "good.jpg", 300, 200);
  const file = (name: string, buffer: Buffer) => ({ name, mimeType: "image/png", buffer });
  const alert = page.getByRole("alert");

  await choose(page, file("empty.png", Buffer.alloc(0)));
  await expect(alert).toContainText("“empty.png” is empty");
  await choose(page, file("notes.png", Buffer.from("this is plain text")));
  await expect(alert).toContainText("“notes.png” is not a JPG, PNG or WebP photo");
  await page.screenshot({ path: info.outputPath("error.png"), fullPage: true });

  await choose(page, good);
  await done(page);
  await expect(alert).toHaveCount(0);

  await choose(page, file("damaged.jpg", good.buffer.subarray(0, 200)));
  await expect(alert).toContainText("“damaged.jpg” could not be opened");
  await expect(page.getByRole("heading", { name: "good.jpg" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download PNG" })).toBeEnabled();
});

test("a failing engine gives a message and the photo can be tried again", async ({ page }) => {
  await page.addInitScript(() => {
    // While `fail` is true, the engine receives a setting that it refuses.
    const send = Worker.prototype.postMessage as (message: unknown, transfer: unknown) => void;
    Worker.prototype.postMessage = function (message: { settings: object }, transfer: unknown) {
      const { fail } = window as { fail?: boolean };
      if (fail && message.settings) message.settings = { ...message.settings, omega: 5 };
      send.call(this, message, transfer);
    };
    Object.assign(window, { fail: true });
  });
  await page.goto("/#/image");
  const file = await photo(page, "a.jpg", 300, 200);
  await choose(page, file);
  await expect(page.getByRole("alert")).toContainText("The fog could not be removed");
  await expect(page.getByRole("button", { name: "Download PNG" })).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { fail: false }));
  await choose(page, file);
  await done(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("photos can be dropped anywhere on the page", async ({ page }, info) => {
  await page.goto("/#/image");
  const { name, mimeType, buffer } = await photo(page, "dropped.jpg", 300, 200);
  const drop = async (target: string, files: number) => {
    const dataTransfer = await page.evaluateHandle(
      ({ name, mimeType, base64, files }) => {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const transfer = new DataTransfer();
        for (let i = 0; i < files; i++) {
          transfer.items.add(new File([bytes], name, { type: mimeType }));
        }
        return transfer;
      },
      { name, mimeType, base64: buffer.toString("base64"), files },
    );
    await page.dispatchEvent(target, "dragover", { dataTransfer });
    await expect(page.locator(".drop-zone.over")).toBeVisible();
    await page.screenshot({ path: info.outputPath("dragging.png") });
    await page.dispatchEvent(target, "drop", { dataTransfer });
    await expect(page.locator(".drop-zone.over")).toHaveCount(0);
  };
  await drop(".drop-zone", 2);
  await expect(page.getByRole("alert")).toContainText("Drop one JPG, PNG or WebP photo");
  await drop("header", 1);
  await done(page);
  await expect(page.getByRole("heading", { name: "dropped.jpg" })).toBeVisible();
});

test("a 48 megapixel photo is scaled down and the page stays responsive", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await slowEngine(page, 1000);
  await page.goto("/#/image");
  const file = await photo(page, "huge.jpg", 8000, 6000);
  // Records the longest time in which the page could not react.
  await page.evaluate(() => {
    const state = Object.assign(window, { longestPause: 0 });
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      state.longestPause = Math.max(state.longestPause, now - last);
      last = now;
    }, 10);
  });
  await choose(page, file);
  await expect(page.getByRole("status")).toContainText("Removing fog…", { timeout: 30_000 });
  await expect(page.getByRole("progressbar")).toBeVisible();
  await page.screenshot({ path: info.outputPath("processing.png"), fullPage: true });
  await done(page);

  await expect(page.getByText("This photo has 8000 × 6000 pixels.")).toBeVisible();
  await expect(page.getByTestId("dimensions")).toHaveText("3265 × 2449 pixels");
  await expect(enhanced(page)).toHaveJSProperty("width", 3265);
  await page.screenshot({ path: info.outputPath("scaled.png"), fullPage: true });

  const time = await page.getByTestId("time").textContent();
  const pause = await page.evaluate(
    () => (window as unknown as { longestPause: number }).longestPause,
  );
  console.log(`${info.project.name}: 8 MP took ${time}, longest pause ${pause.toFixed(0)} ms`);
  // Opening the photo and removing the fog on the page's own thread would take longer.
  expect(pause).toBeLessThan(1500);
});

test("the size limits keep the shape of the photo", async ({ page }) => {
  await page.goto("/");
  const sizes = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { fitPhoto } = await load("/src/images/photoSize.ts");
    const { downloadName } = await load("/src/images/openPhoto.ts");
    return [
      fitPhoto(4000, 2000), // exactly the limit
      fitPhoto(3024, 4032),
      fitPhoto(16000, 400), // few pixels, but one very long side
      fitPhoto(60000, 1),
      downloadName("holiday.jpg"),
      downloadName(".png"),
      downloadName("no extension"),
    ];
  });
  expect(sizes).toEqual([
    { width: 4000, height: 2000 },
    { width: 2449, height: 3265 },
    { width: 8192, height: 204 },
    { width: 8192, height: 1 },
    "holiday-fogfi.png",
    "photo-fogfi.png",
    "no extension-fogfi.png",
  ]);
});

test("workers, canvases and object URLs are freed", async ({ page }) => {
  const counts = await countResources(page);
  await slowEngine(page, 1000);
  await page.goto("/#/image");
  await choose(page, await photo(page, "a.jpg", 300, 200));
  await done(page);
  expect(await counts()).toEqual({ workers: 0, urls: 0 });

  for (let i = 0; i < 2; i++) {
    const saving = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download PNG" }).click();
    await (await saving).path();
  }
  expect((await counts()).urls).toBe(1);

  // Leave while a large photo is still being processed.
  await choose(page, await photo(page, "large.jpg", 3000, 2400));
  await expect(page.getByRole("status")).toContainText("Removing fog…");
  expect((await counts()).workers).toBe(1);
  await page.getByRole("link", { name: "Start over" }).click();
  // The start screen has no worker, so none may be left.
  await expect.poll(counts).toEqual({ workers: 0, urls: 0 });

  await page.goBack();
  await done(page);
  const canvases = await page.locator("canvas").elementHandles();
  expect(canvases).toHaveLength(2);
  await page.getByRole("link", { name: "Start over" }).click();
  for (const canvas of canvases) {
    // Polled, because the page changes a moment after the click.
    await expect
      .poll(() => canvas.evaluate((node) => (node as HTMLCanvasElement).width))
      .toBe(0);
  }
});
