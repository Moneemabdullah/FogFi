import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoSidewaysScroll } from "./helpers";

// Chrome invents two cameras. These tests must never open the computer's real one.
test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream=device-count=2,fps=30",
      "--use-fake-ui-for-media-stream",
    ],
  },
});

interface Frame {
  at: number;
  width: number;
  height: number;
  mode: string;
  continues: boolean;
  live: boolean;
}

/** What the tests see of the camera and the worker. Filled by `watch`. */
interface Probe {
  tracks: MediaStreamTrack[];
  constraints: MediaStreamConstraints[];
  frames: Frame[];
  waiting: number;
  mostWaiting: number;
  openWorkers: number;
  /** Makes the engine slower, to imitate a slow device. */
  delay: number;
  hidden: boolean;
}
declare global {
  interface Window {
    probe: Probe;
    allow: () => void;
  }
}

/** Records every camera track and every frame sent to the engine. */
async function watch(page: Page) {
  await page.addInitScript(() => {
    const probe: Probe = {
      tracks: [],
      constraints: [],
      frames: [],
      waiting: 0,
      mostWaiting: 0,
      openWorkers: 0,
      delay: 0,
      hidden: false,
    };
    window.probe = probe;
    Object.defineProperty(document, "hidden", { get: () => probe.hidden });

    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      probe.constraints.push(constraints ?? {});
      const stream = await open(constraints);
      probe.tracks.push(...stream.getTracks());
      return stream;
    };

    const RealWorker = window.Worker;
    window.Worker = class extends RealWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        probe.openWorkers++;
        this.addEventListener("message", () => probe.waiting--);
      }
      postMessage(request: any, transfer: any) {
        const { image, settings, continues, live } = request;
        probe.frames.push({
          at: performance.now(),
          width: image.width,
          height: image.height,
          mode: settings.mode,
          continues,
          live,
        });
        probe.mostWaiting = Math.max(probe.mostWaiting, ++probe.waiting);
        if (probe.delay) setTimeout(() => super.postMessage(request, transfer), probe.delay);
        else super.postMessage(request, transfer);
      }
      terminate() {
        probe.openWorkers--;
        super.terminate();
      }
    };
  });
}

/** Small, fast frames, so that the tests do not depend on the computer's speed. */
async function openScreen(page: Page, settings: object = {}) {
  await watch(page);
  await page.addInitScript((saved) => {
    localStorage.setItem("fogfi-settings", JSON.stringify(saved));
  }, { mode: "fast", frameSize: 320, cameraFps: 10, ...settings });
  await page.goto("/#/camera");
}

const startButton = (page: Page) => page.getByRole("button", { name: "Start camera" });
const stopButton = (page: Page) => page.getByRole("button", { name: "Stop" });

async function start(page: Page) {
  await startButton(page).click();
  await expect(page.getByTestId("fps")).toHaveText(/^\d+\.\d FPS$/, { timeout: 15_000 });
}

const trackStates = (page: Page) =>
  page.evaluate(() => window.probe.tracks.map((track) => track.readyState));
const frameCount = (page: Page) => page.evaluate(() => window.probe.frames.length);

/** The camera light is off, no worker is left and no frame is processed any more. */
async function expectAllClosed(page: Page, tracks = 1) {
  await expect.poll(() => trackStates(page)).toEqual(Array(tracks).fill("ended"));
  expect(await page.evaluate(() => window.probe.openWorkers)).toBe(0);
  const count = await frameCount(page);
  await page.waitForTimeout(400);
  expect(await frameCount(page)).toBe(count);
}

/** Replaces getUserMedia by one that fails as browsers do. */
async function failWith(page: Page, name: string) {
  await page.evaluate((errorName) => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("test", errorName));
  }, name);
}

test("shows and measures the live picture, then Stop switches everything off", async ({
  page,
}, info) => {
  const errors = collectErrors(page);
  await openScreen(page);
  await expect(startButton(page)).toBeVisible();
  expect(await page.evaluate(() => window.probe.constraints.length)).toBe(0);
  await page.screenshot({ path: info.outputPath("off.png"), fullPage: true });

  await start(page);
  const camera = await page.evaluate(() => ({
    labels: window.probe.tracks.map((track) => track.label),
    kinds: window.probe.tracks.map((track) => track.kind),
    constraints: window.probe.constraints[0],
  }));
  expect(camera.labels).toEqual([expect.stringMatching(/^fake_device_\d/)]);
  expect(camera.kinds).toEqual(["video"]);
  expect(camera.constraints).toMatchObject({
    audio: false,
    video: { facingMode: { ideal: "environment" } },
  });

  // Both pictures move, and the enhanced one has the size that is shown.
  const enhanced = page.getByRole("img", { name: "Live picture without fog" });
  const pixels = () => enhanced.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const before = await pixels();
  await expect.poll(pixels).not.toBe(before);
  const size = await enhanced.evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
  expect(Math.max(...size)).toBe(320);
  await expect(page.getByTestId("size")).toHaveText(size.join(" × "));
  await expect(page.getByTestId("milliseconds")).toHaveText(/^\d+ ms$/);
  const video = page.locator("video");
  expect(await video.evaluate((v: HTMLVideoElement) => [v.playsInline, v.muted, v.paused])).toEqual(
    [true, true, false],
  );

  // The result is on the screen without scrolling.
  const box = (await enhanced.boundingBox())!;
  expect(box.y).toBeGreaterThan(0);
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: info.outputPath("running.png"), fullPage: true });

  await stopButton(page).click();
  await expectAllClosed(page);
  await expect(startButton(page)).toBeFocused();
  expect(await video.evaluate((v: HTMLVideoElement) => v.srcObject)).toBeNull();

  // It can be used again.
  await start(page);
  await stopButton(page).click();
  await expectAllClosed(page, 2);
  expect(errors).toEqual([]);
});

test("leaving the screen switches the camera off", async ({ page }) => {
  await openScreen(page);
  await start(page);
  await page.getByRole("link", { name: "Start over" }).click();
  await expect(page.getByRole("heading", { name: /^Remove fog/ })).toBeVisible();
  await expectAllClosed(page);
});

for (const leave of ["Stop", "Start over"]) {
  test(`permission that arrives after ${leave} switches the camera off again`, async ({
    page,
  }) => {
    await openScreen(page);
    await page.evaluate(() => {
      const open = navigator.mediaDevices.getUserMedia;
      const allowed = new Promise<void>((resolve) => (window.allow = resolve));
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        await allowed;
        return open(constraints);
      };
    });
    await startButton(page).click();
    await expect(page.getByRole("status")).toContainText("allow FogFi to use it");
    if (leave === "Stop") await stopButton(page).click();
    else await page.getByRole("link", { name: "Start over" }).click();

    await page.evaluate(() => window.allow());
    await expect.poll(() => trackStates(page)).toHaveLength(1);
    await expectAllClosed(page);
  });
}

test("never queues frames and keeps to the frame limit", async ({ page }) => {
  await openScreen(page, { cameraFps: 5 });
  await start(page);
  await page.waitForTimeout(3000);
  const { frames, mostWaiting } = await page.evaluate(() => window.probe);
  expect(mostWaiting).toBe(1);
  const seconds = (frames.at(-1)!.at - frames[0].at) / 1000;
  const rate = (frames.length - 1) / seconds;
  expect(rate).toBeLessThan(5.5);
  expect(rate).toBeGreaterThan(3);
  expect(frames.every((frame) => frame.live)).toBe(true);
  expect(frames[0].continues).toBe(false);
  expect(frames.slice(1).every((frame) => frame.continues)).toBe(true);
});

test("says so when the device is too slow, with the measured speed", async ({ page }, info) => {
  await openScreen(page, { cameraFps: 15 });
  await page.evaluate(() => (window.probe.delay = 300));
  await start(page);
  await expect(page.getByText("This device is too slow for 15 frames")).toBeVisible();
  const { shown, real, mostWaiting } = await page.evaluate(() => {
    const recent = window.probe.frames.slice(-4);
    return {
      shown: parseFloat(document.querySelector("[data-testid=fps]")!.textContent!),
      real: 3000 / (recent[3].at - recent[0].at),
      mostWaiting: window.probe.mostWaiting,
    };
  });
  expect(mostWaiting).toBe(1);
  expect(Math.abs(shown - real)).toBeLessThan(1);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: info.outputPath("slow.png"), fullPage: true });
});

test("mode, resolution and frame limit apply at once and are shared", async ({ page }) => {
  await openScreen(page);
  await start(page);
  const last = () => page.evaluate(() => window.probe.frames.at(-1)!);

  await page.getByLabel("Resolution").selectOption("480");
  await expect.poll(async () => (await last()).width).toBe(480);
  await expect(page.getByTestId("size")).toHaveText(/^480 × /);
  await page.getByLabel("Mode").selectOption("balanced");
  await expect.poll(async () => (await last()).mode).toBe("balanced");

  // Each change starts a new sequence, and only its first frame does not continue.
  const frames = await page.evaluate(() => window.probe.frames);
  const first = frames.filter((frame) => !frame.continues);
  expect(first.map(({ width, mode }) => [width, mode])).toEqual([
    [320, "fast"],
    [480, "fast"],
    [480, "balanced"],
  ]);

  await page.getByLabel("Frame limit").selectOption("5");
  await page.waitForTimeout(500);
  const from = await frameCount(page);
  await page.waitForTimeout(2000);
  expect((await frameCount(page)) - from).toBeLessThanOrEqual(12);
  expect(await trackStates(page)).toEqual(["live"]); // the camera was not opened again

  await page.getByRole("button", { name: "Settings" }).click();
  expect(await trackStates(page)).toEqual(["live"]); // the camera keeps running
  await expect(page.getByRole("radio", { name: "Balanced" })).toBeChecked();
  await expect(page.getByLabel("Camera frame limit")).toHaveValue("5");
});

test("another camera can be chosen", async ({ page }) => {
  await openScreen(page);
  await expect(page.getByRole("combobox", { name: "Camera", exact: true })).toHaveCount(0);
  await start(page);
  const select = page.getByRole("combobox", { name: "Camera", exact: true });
  await expect(select.getByRole("option")).toHaveText([/^fake_device_0/, /^fake_device_1/]);

  const current = await select.inputValue();
  const other = await select
    .getByRole("option")
    .evaluateAll(
      (options, id) => (options as HTMLOptionElement[]).find((o) => o.value !== id)!.value,
      current,
    );
  await select.selectOption(other);
  await expect.poll(() => trackStates(page)).toEqual(["ended", "live"]);
  await expect(page.getByTestId("fps")).toHaveText(/FPS$/);
  await expect(select).toHaveValue(other);
  expect(await page.evaluate(() => window.probe.tracks[1].getSettings().deviceId)).toBe(other);
  expect(await page.evaluate(() => window.probe.openWorkers)).toBe(1);
});

test("pauses while the tab is hidden and continues afterwards", async ({ page }) => {
  await openScreen(page);
  await start(page);
  const setHidden = (hidden: boolean) =>
    page.evaluate((value) => {
      window.probe.hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);

  await setHidden(true);
  await page.waitForTimeout(200);
  const paused = await frameCount(page);
  await page.waitForTimeout(700);
  expect(await frameCount(page)).toBe(paused);

  await setHidden(false);
  await expect.poll(() => frameCount(page)).toBeGreaterThan(paused + 2);
  // The scene may have changed meanwhile, so this is a new sequence.
  expect(await page.evaluate((i) => window.probe.frames[i].continues, paused)).toBe(false);
});

test("turning the phone changes the frame size during use", async ({ page }) => {
  await openScreen(page);
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [640, 480];
    const context = canvas.getContext("2d")!;
    let step = 0;
    setInterval(() => {
      context.fillStyle = `hsl(${(step += 5)} 40% 60%)`;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }, 40);
    window.allow = () => ([canvas.width, canvas.height] = [480, 640]);
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(30);
  });
  await start(page);
  await expect(page.getByTestId("size")).toHaveText("320 × 240");
  await page.evaluate(() => window.allow());
  await expect(page.getByTestId("size")).toHaveText("240 × 320");
  const upright = await page.evaluate(() =>
    window.probe.frames.filter((frame) => frame.height === 320).map((frame) => frame.continues),
  );
  expect(upright[0]).toBe(false);
  expect(upright.slice(1)).not.toContain(false);

  const enhanced = page.getByRole("img", { name: "Live picture without fog" });
  const box = (await enhanced.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expectNoSidewaysScroll(page);
});

test("the result is visible on a phone held sideways", async ({ page }, info) => {
  await page.setViewportSize({ width: 740, height: 375 });
  await openScreen(page);
  await start(page);
  const enhanced = page.getByRole("img", { name: "Live picture without fog" });
  const box = (await enhanced.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(375);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: info.outputPath("sideways.png") });
});

test("works without requestVideoFrameCallback", async ({ page }) => {
  await page.addInitScript(() => {
    delete (HTMLVideoElement.prototype as any).requestVideoFrameCallback;
    delete (HTMLVideoElement.prototype as any).cancelVideoFrameCallback;
  });
  await openScreen(page);
  await start(page);
  await stopButton(page).click();
  await expectAllClosed(page);
});

test("saves the enhanced picture as PNG", async ({ page }) => {
  await openScreen(page);
  await start(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save snapshot" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^fogfi-camera-[\d-]+T[\d-]+\.png$/);
  const bytes = await readFile(await file.path());
  expect(bytes.subarray(1, 4).toString()).toBe("PNG");
  expect(bytes.readUInt32BE(16)).toBe(320); // width in the PNG header
  const message = page.getByRole("status").filter({ hasText: "Snapshot sent to your downloads" });
  await expect(message).toBeVisible();
});

for (const [name, text] of [
  ["NotAllowedError", "Allow it with the camera or lock symbol"],
  ["NotFoundError", "Connect a camera"],
  ["NotReadableError", "used by another program"],
  ["OverconstrainedError", "use any available camera"],
  ["UnknownError", "Reload the page"],
]) {
  test(`explains ${name} and can start afterwards`, async ({ page }, info) => {
    const errors = collectErrors(page);
    await openScreen(page);
    await page.evaluate(() => {
      const { mediaDevices } = navigator;
      const open = mediaDevices.getUserMedia;
      window.allow = () => (mediaDevices.getUserMedia = open);
    });
    await failWith(page, name);
    await startButton(page).click();
    await expect(page.getByRole("alert")).toContainText(text);
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: info.outputPath("problem.png"), fullPage: true });

    await page.evaluate(() => window.allow());
    await start(page);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

for (const [secure, text] of [
  [false, "starts with https://"],
  [true, "This browser cannot use a camera"],
] as const) {
  test(`explains a missing camera function, secure page: ${secure}`, async ({ page }) => {
    await openScreen(page);
    await page.evaluate((isSecure) => {
      Object.defineProperty(navigator, "mediaDevices", { value: undefined });
      Object.defineProperty(window, "isSecureContext", { value: isSecure });
    }, secure);
    await startButton(page).click();
    await expect(page.getByRole("alert")).toContainText(text);
    // Leaving must not fail either.
    await page.getByRole("link", { name: "Start over" }).click();
    await expect(page.getByRole("heading", { name: /^Remove fog/ })).toBeVisible();
  });
}

test("explains a camera that is unplugged during use", async ({ page }) => {
  await openScreen(page);
  await start(page);
  await page.evaluate(() => window.probe.tracks[0].dispatchEvent(new Event("ended")));
  await expect(page.getByRole("alert")).toContainText("camera was disconnected");
  await expect(startButton(page)).toBeVisible();
  await expectAllClosed(page);
});

test("explains a camera that sends no pictures", async ({ page }) => {
  await openScreen(page);
  await start(page);
  // Pausing the video has the same effect as a camera that falls silent.
  await page.locator("video").evaluate((video: HTMLVideoElement) => video.pause());
  await expect(page.getByRole("alert")).toContainText("sends no pictures");
  await stopButton(page).click();
  await expectAllClosed(page);
});

test("explains a camera that never sends a picture", async ({ page }) => {
  await openScreen(page);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = document.createElement("canvas").captureStream(0);
      window.probe.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  await startButton(page).click();
  await expect(page.getByRole("alert")).toContainText("sends no pictures");
  await stopButton(page).click();
  await expectAllClosed(page);
});

test("explains an engine failure and switches the camera off", async ({ page }) => {
  await openScreen(page);
  await start(page);
  // The worker answers with an error, as it does when the Rust engine refuses a frame.
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (request: any, transfer: any) {
      send.call(this, { ...request, settings: { ...request.settings, omega: 5 } }, transfer);
    };
  });
  await expect(page.getByRole("alert")).toContainText("The fog removal stopped");
  await expect(page.getByRole("alert")).toContainText("omega");
  await expectAllClosed(page);
});

test("explains an engine that cannot start", async ({ page }) => {
  await page.route(/fogfi_engine_bg\.wasm/, (route) => route.abort());
  await openScreen(page);
  await startButton(page).click();
  await expect(page.getByRole("alert")).toContainText("The fog removal stopped");
  await expectAllClosed(page);
});
