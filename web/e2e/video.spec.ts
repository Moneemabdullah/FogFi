import { readFile, writeFile } from "node:fs/promises";
import { test as base, expect, type Page } from "@playwright/test";
import { collectErrors, expectNoSidewaysScroll, slowEngine } from "./helpers";

interface TestVideo {
  width?: number;
  height?: number;
  /** Start of each frame in seconds. Uneven steps show if timing is kept. */
  times?: number[];
  sound?: boolean;
  rotation?: 0 | 90;
  type?: "mp4" | "webm";
  /** Leaves out the length, as many browsers do when they record. */
  endless?: boolean;
}

/** `maker` is a second tab that makes and examines videos, apart from the tested one. */
const test = base.extend<{ maker: Page }>({
  maker: async ({ context, page }, use) => {
    const maker = await context.newPage();
    await maker.goto("/");
    await page.bringToFront();
    await use(maker);
  },
});

const even = (count: number, step: number) => Array.from({ length: count }, (_, i) => i * step);
/** Twelve frames of 0.1 s, then six of 0.2 s: 2.4 seconds. */
const UNEVEN = [...even(12, 0.1), ...even(6, 0.2).map((time) => 1.2 + time)];

/** Mediabunny in the page, from Vite's development server. */
const LIBRARY = "/@id/mediabunny";

/**
 * Makes a foggy video in the browser. A dark block moves to the right by one step
 * per frame, which shows later whether a frame is at its proper time.
 */
async function makeVideo(page: Page, options: TestVideo = {}) {
  const base64 = await page.evaluate(
    async ([library, { width = 320, height = 240, times, sound, rotation = 0, type = "mp4", endless }]) => {
      const m = await import(/* @vite-ignore */ library);
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d")!;
      const output = new m.Output({
        format: type === "mp4" ? new m.Mp4OutputFormat() : new m.WebMOutputFormat({ appendOnly: endless }),
        target: new m.BufferTarget(),
      });
      const codec = type === "mp4" ? "avc" : "vp8";
      const video = new m.CanvasSource(canvas, { codec, quality: m.QUALITY_HIGH });
      output.addVideoTrack(video, { rotation });
      const audio = sound
        ? new m.AudioBufferSource({ codec: "opus", quality: m.QUALITY_MEDIUM })
        : null;
      if (audio) output.addAudioTrack(audio);
      await output.start();
      const end = times!.at(-1)! + (times!.at(-1)! - times!.at(-2)!);
      if (audio) {
        const buffer = new AudioBuffer({ length: end * 48000, sampleRate: 48000 });
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 17) / 4;
        await audio.add(buffer);
        audio.close();
      }
      for (const [i, time] of times!.entries()) {
        const fog = context.createLinearGradient(0, 0, 0, height);
        fog.addColorStop(0, "rgb(215 218 222)");
        fog.addColorStop(1, "rgb(150 158 160)");
        context.fillStyle = fog;
        context.fillRect(0, 0, width, height);
        context.fillStyle = "rgb(100 104 108)";
        context.fillRect(((i % 18) * width) / 18, height / 4, width / 18, height / 2);
        await video.add(time, (times![i + 1] ?? end) - time);
      }
      await output.finalize();
      const bytes = new Uint8Array(output.target.buffer);
      let text = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      return btoa(text);
    },
    [LIBRARY, { times: UNEVEN, ...options }] as const,
  );
  return Buffer.from(base64, "base64");
}

/** Reads a video with the library: size, length, time and block position of each frame. */
async function inspect(page: Page, video: Buffer) {
  return page.evaluate(
    async ([library, base64]) => {
      const m = await import(/* @vite-ignore */ library);
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const input = new m.Input({
        source: new m.BlobSource(new Blob([bytes])),
        formats: m.ALL_FORMATS,
      });
      const track = await input.getPrimaryVideoTrack();
      const audio = await input.getPrimaryAudioTrack();
      const times: number[] = [];
      const blocks: number[] = [];
      const colors: number[][] = [];
      for await (const sample of new m.VideoSampleSink(track).samples()) {
        const { displayWidth: width, displayHeight: height } = sample;
        const context = new OffscreenCanvas(width, height).getContext("2d")!;
        sample.draw(context, 0, 0);
        // The darkest of the 18 places in the middle row is the block.
        const row = Array.from({ length: 18 }, (_, i) => {
          const x = Math.floor(((i + 0.5) * width) / 18);
          return context.getImageData(x, height >> 1, 1, 1).data[1];
        });
        blocks.push(row.indexOf(Math.min(...row)));
        colors.push([...context.getImageData(width >> 1, height - 4, 1, 1).data]);
        times.push(sample.timestamp);
        sample.close();
      }
      return {
        width: await track.getDisplayWidth(),
        height: await track.getDisplayHeight(),
        rotation: await track.getRotation(),
        duration: await track.getDurationFromMetadata(),
        sound: audio ? await audio.computeDuration() : null,
        times,
        blocks,
        colors,
      };
    },
    [LIBRARY, video.toString("base64")] as const,
  );
}

function choose(page: Page, buffer: Buffer, name = "foggy road.mp4") {
  return page
    .getByLabel("Choose a video")
    .setInputFiles({ name, mimeType: name.endsWith("webm") ? "video/webm" : "video/mp4", buffer });
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Presses "Remove fog" once the video has been checked. */
const start = (page: Page) => button(page, "Remove fog").click();

async function finish(page: Page) {
  await expect(page.getByRole("status")).toContainText("Finished", { timeout: 60_000 });
}

async function download(page: Page) {
  const waiting = page.waitForEvent("download");
  await page.getByRole("link", { name: /^Download/ }).click();
  const file = await waiting;
  return { name: file.suggestedFilename(), video: await readFile(await file.path()) };
}

/** What the browser itself says about the finished video. */
function playedResult(page: Page) {
  return page.getByLabel("Enhanced video").evaluate(async (video: HTMLVideoElement) => {
    if (video.readyState < 1) await new Promise((done) => (video.onloadedmetadata = done));
    return { width: video.videoWidth, height: video.videoHeight, duration: video.duration };
  });
}

const storedFiles = (page: Page) =>
  page.evaluate(async () => {
    const names: string[] = [];
    for await (const name of (await navigator.storage.getDirectory()).keys()) names.push(name);
    return names;
  });

/** Counts object URLs and workers that are still open. Call before opening the page. */
async function trackResources(page: Page) {
  await page.addInitScript(() => {
    const open = { urls: new Set<string>(), workers: new Set<Worker>() };
    Object.assign(window, { open_: open });
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (blob) => {
      const url = createObjectURL.call(URL, blob);
      open.urls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      open.urls.delete(url);
      revokeObjectURL.call(URL, url);
    };
    const terminate = Worker.prototype.terminate;
    Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        // Only our engine. The library has workers of its own for timers.
        if (String(url).includes("engine/worker")) open.workers.add(this);
      }
      terminate() {
        open.workers.delete(this);
        terminate.call(this);
      }
    };
  });
}

const openResources = (page: Page) =>
  page.evaluate(() => {
    const { urls, workers } = (window as any).open_;
    return { urls: urls.size, workers: workers.size };
  });

const hideWebCodecs = (page: Page) =>
  page.addInitScript(() => {
    delete (window as any).VideoEncoder;
    delete (window as any).VideoDecoder;
  });

const processedFrames = async (page: Page) =>
  Number(await page.locator("dt:text-is('Processed frames') + dd").textContent());

test("every frame is processed and keeps its time, and the sound stays", async ({ page, maker }, info) => {
  const errors = collectErrors(page);
  await page.goto("/#/video");
  await page.screenshot({ path: info.outputPath("empty.png"), fullPage: true });
  const source = await makeVideo(maker, { sound: true });
  await choose(page, source);
  await expect(button(page, "Remove fog")).toBeVisible();
  await expect(page.getByText("0:02.4")).toBeVisible();
  await expect(page.getByLabel("Original video")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: info.outputPath("ready.png"), fullPage: true });

  await start(page);
  await finish(page);
  await expect(page.getByText("100 %")).toBeVisible();
  expect(await processedFrames(page)).toBe(18);
  const played = await playedResult(page);
  expect([played.width, played.height]).toEqual([320, 240]);
  expect(Math.abs(played.duration - 2.4)).toBeLessThan(0.05);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: info.outputPath("done.png"), fullPage: true });

  const { name, video } = await download(page);
  expect(name).toBe("foggy road-fogfi.webm"); // WebM keeps Opus sound without a new encoding
  const before = await inspect(maker, source);
  const after = await inspect(maker, video);
  expect(after.times).toHaveLength(18);
  for (const [i, time] of UNEVEN.entries()) expect(after.times[i]).toBeCloseTo(time, 2);
  expect(after.blocks).toEqual(even(18, 1));
  expect(after.sound).toBeCloseTo(2.4, 1);
  // Fog removal makes the ground clearly darker.
  expect(before.colors[9][1] - after.colors[9][1]).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test("large and rotated videos are scaled and turned upright", async ({ page, maker }, info) => {
  await page.goto("/#/video");
  const source = await makeVideo(maker, {
    width: 1000,
    height: 562,
    rotation: 90,
    times: even(5, 0.1),
  });
  await choose(page, source, "phone.mov");
  await start(page);
  await finish(page);
  const { name, video } = await download(page);
  expect(name).toBe("phone-fogfi.mp4");
  const after = await inspect(maker, video);
  expect(after).toMatchObject({ width: 358, height: 640, rotation: 0, sound: null });
  expect(after.duration).toBeCloseTo(0.5, 1);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: info.outputPath("portrait.png"), fullPage: true });
});

for (const fallback of [false, true]) {
  const name = fallback ? "without WebCodecs" : "with WebCodecs";
  test(`a file with endless length and odd size works ${name}`, async ({ page, maker }) => {
    if (fallback) await hideWebCodecs(page);
    // Chrome soon corrects the length of a file as small as this one, but not of a
    // long recording. This makes the small file behave like a long one.
    await page.addInitScript(() => {
      const { get } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "duration")!;
      Object.assign(window, { endless: true });
      Object.defineProperty(HTMLMediaElement.prototype, "duration", {
        get() {
          return (window as any).endless ? Infinity : get!.call(this);
        },
      });
    });
    await page.goto("/#/video");
    const source = await makeVideo(maker, {
      width: 201,
      height: 151,
      type: "webm",
      endless: true,
    });
    await choose(page, source, "recording.webm");
    await expect(button(page, "Remove fog")).toBeVisible();
    expect((await inspect(maker, source)).duration).toBeNull();
    await expect(page.getByText("0:02.4")).toBeVisible();
    await start(page);
    await finish(page);
    await page.evaluate(() => Object.assign(window, { endless: false }));
    const played = await playedResult(page);
    expect([played.width, played.height]).toEqual([200, 150]);
    expect(Math.abs(played.duration - 2.4)).toBeLessThan(fallback ? 0.6 : 0.05);
  });
}

test("pause holds the work, resume continues and stop keeps a valid part", async ({ page, maker }, info) => {
  const errors = collectErrors(page);
  await slowEngine(page, 100);
  await page.goto("/#/video");
  await choose(page, await makeVideo(maker, { times: even(100, 0.1) }));
  await start(page);
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(3);
  await page.screenshot({ path: info.outputPath("working.png"), fullPage: true });
  await expectNoSidewaysScroll(page);

  await button(page, "Pause").click();
  await expect(page.getByRole("status")).toHaveText("Paused.");
  await page.waitForTimeout(500); // the current frame may still finish
  const frame = () =>
    page.getByLabel("Enhanced frame").evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const held = await frame();
  await page.waitForTimeout(500);
  expect(await frame()).toBe(held);

  const count = await processedFrames(page);
  await button(page, "Resume").click();
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(count + 3);
  await button(page, "Pause").click(); // stopping must also work while paused
  await button(page, "Stop").click();
  await expect(page.getByRole("status")).toContainText("part finished so far");
  const frames = await processedFrames(page);
  expect(frames).toBeLessThan(100);

  const after = await inspect(maker, (await download(page)).video);
  expect(after.times).toHaveLength(frames);
  expect(after.duration).toBeCloseTo(frames / 10, 1);
  expect(after.blocks).toEqual(even(frames, 1).map((i) => i % 18));

  await button(page, "Process again").click();
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("stopping before the first frame says that nothing was kept", async ({ page, maker }) => {
  await slowEngine(page, 1500);
  await page.goto("/#/video");
  await choose(page, await makeVideo(maker));
  await start(page);
  await button(page, "Stop").click();
  // The frame in progress may still be finished, so both answers are possible.
  await expect(page.getByRole("status")).toContainText(/discarded|part finished/);
  await expect(page.getByRole("button", { name: /Remove fog|Process again/ })).toBeVisible();
});

test("leaving or choosing another video cancels and frees everything", async ({ page, maker }) => {
  const errors = collectErrors(page);
  await trackResources(page);
  await slowEngine(page, 100);
  await page.goto("/#/video");
  const long = await makeVideo(maker, { times: even(100, 0.1) });
  const short = await makeVideo(maker, { times: even(4, 0.1) });

  await choose(page, long);
  await start(page);
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(2);
  expect(await openResources(page)).toEqual({ urls: 1, workers: 1 });
  expect(await storedFiles(page)).not.toEqual([]);

  await choose(page, short, "short.mp4");
  await expect(button(page, "Remove fog")).toBeVisible();
  await expect.poll(() => openResources(page)).toEqual({ urls: 1, workers: 0 });
  await expect.poll(() => storedFiles(page)).toEqual([]);
  await start(page);
  await finish(page);
  expect(await openResources(page)).toEqual({ urls: 2, workers: 0 });
  expect(await storedFiles(page)).toHaveLength(1);

  await button(page, "Process again").click();
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "About" }).click();
  await expect.poll(() => openResources(page)).toEqual({ urls: 0, workers: 0 });
  await expect.poll(() => storedFiles(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a result left behind by a closed tab is deleted", async ({ page, maker }) => {
  await page.goto("/#/video");
  await page.evaluate(async () => {
    const folder = await navigator.storage.getDirectory();
    await folder.getFileHandle("fogfi-video-old", { create: true });
  });
  await choose(page, await makeVideo(maker, { times: even(3, 0.1) }));
  await start(page);
  await finish(page);
  expect(await storedFiles(page)).not.toContain("fogfi-video-old");
});

test("unusable files are explained", async ({ page, maker }, info) => {
  await page.goto("/#/video");
  await choose(page, Buffer.from("this is not a video"), "broken.mp4");
  await expect(page.getByRole("alert")).toContainText("cannot open the video");
  await page.screenshot({ path: info.outputPath("error.png"), fullPage: true });
  await expectNoSidewaysScroll(page);

  await choose(page, Buffer.alloc(0), "empty.mp4");
  await expect(page.getByRole("alert")).toContainText("This file is empty");

  // The screen still works afterwards.
  await choose(page, await makeVideo(maker, { times: even(3, 0.1) }));
  await expect(button(page, "Remove fog")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an encoder error is explained and nothing is left behind", async ({ page, maker }) => {
  await trackResources(page);
  await page.goto("/#/video");
  await choose(page, await makeVideo(maker));
  await expect(button(page, "Remove fog")).toBeVisible();
  await page.evaluate(() => {
    const encode = VideoEncoder.prototype.encode;
    let calls = 0;
    VideoEncoder.prototype.encode = function (...args) {
      if (++calls > 5) throw new DOMException("no more encoding", "EncodingError");
      return encode.apply(this, args);
    };
  });
  await start(page);
  await expect(page.getByRole("alert")).toContainText("unfinished result was discarded");
  await expect(button(page, "Remove fog")).toBeVisible();
  expect(await openResources(page)).toEqual({ urls: 1, workers: 0 });
  await expect.poll(() => storedFiles(page)).toEqual([]);
});

test("a file that changed on the disk is explained and can be chosen again", async ({ page, maker }, info) => {
  const path = info.outputPath("foggy.mp4");
  const buffer = Buffer.from((await makeVideo(maker)).buffer);
  await writeFile(path, buffer);
  await page.goto("/#/video");
  await page.locator("input[type=file]").setInputFiles(path);
  await expect(button(page, "Remove fog")).toBeVisible();
  await writeFile(path, Buffer.concat([buffer, Buffer.alloc(10)]));
  await button(page, "Remove fog").click();
  await expect(page.getByRole("alert")).toContainText("can no longer be read");
  await expect(page.locator("input[type=file]")).toHaveValue("");

  await page.locator("input[type=file]").setInputFiles(path);
  await expect(page.getByRole("alert")).toBeHidden();
  await start(page);
  await expect(page.getByRole("status")).toContainText("Finished");
});

test("keyboard focus stays on the buttons", async ({ page, maker }) => {
  await slowEngine(page, 100);
  await page.goto("/#/video");
  await choose(page, await makeVideo(maker, { times: even(100, 0.1) }));
  await button(page, "Remove fog").press("Enter");
  await expect(button(page, "Pause")).toBeFocused();
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(1);
  await button(page, "Pause").press("Enter");
  await expect(button(page, "Resume")).toBeFocused();
  await button(page, "Stop").press("Enter");
  await expect(button(page, "Process again")).toBeFocused();
});

test("an engine error is explained", async ({ page, maker }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: any[]) {
      if (args[0]?.settings) args[0].settings = { ...args[0].settings, omega: 5 };
      post.apply(this, args as any);
    };
  });
  await page.goto("/#/video");
  await choose(page, await makeVideo(maker));
  await start(page);
  await expect(page.getByRole("alert")).toContainText("Fog removal failed. omega must be");
});

test("without disk storage the result stays in memory and says so", async ({ page, maker }) => {
  await page.addInitScript(() => delete (FileSystemFileHandle.prototype as any).createWritable);
  await page.goto("/#/video");
  await choose(page, await makeVideo(maker), `${"long_name_".repeat(12)}.mp4`);
  await expect(page.getByText("keeps the result in memory")).toBeVisible();
  await start(page);
  await finish(page);
  await expectNoSidewaysScroll(page);
  expect((await inspect(maker, (await download(page)).video)).times).toHaveLength(18);
});

test("without WebCodecs the video is recorded with the right length", async ({ page, maker }, info) => {
  const errors = collectErrors(page);
  await trackResources(page);
  const source = await makeVideo(maker, { times: even(18, 0.2), sound: true });
  await hideWebCodecs(page);
  await page.goto("/#/video");
  await choose(page, source);
  await expect(page.getByText("will have no sound")).toBeVisible();
  await expect(page.getByText("only record while the video plays")).toBeVisible();
  await page.screenshot({ path: info.outputPath("fallback.png"), fullPage: true });
  await expectNoSidewaysScroll(page);

  await start(page);
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(1);
  await button(page, "Pause").click();
  await page.waitForTimeout(1500); // must not make the result longer
  await button(page, "Resume").click();
  await finish(page);
  const played = await playedResult(page);
  expect([played.width, played.height]).toEqual([320, 240]);
  expect(Math.abs(played.duration - 3.6)).toBeLessThan(0.6);

  const { name, video } = await download(page);
  expect(name).toBe("foggy road-fogfi.webm");
  const [before, after] = [await inspect(maker, source), await inspect(maker, video)];
  expect(before.colors[9][1] - after.colors.at(-1)![1]).toBeGreaterThan(20);
  // Each picture appears close to its time in the original.
  for (const [i, time] of after.times.entries()) {
    expect(Math.abs(time - after.blocks[i] * 0.2)).toBeLessThan(0.6);
  }
  await page.getByRole("link", { name: "About" }).click();
  await expect.poll(() => openResources(page)).toEqual({ urls: 0, workers: 0 });
  await expect.poll(() => storedFiles(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("recording waits while the tab is hidden and can be stopped", async ({ page, maker }) => {
  const source = await makeVideo(maker, { times: even(100, 0.1) });
  await hideWebCodecs(page);
  await page.goto("/#/video");
  await choose(page, source);
  await start(page);
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(3);
  const setHidden = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await setHidden(true);
  await page.waitForTimeout(500);
  const held = await processedFrames(page);
  await page.waitForTimeout(700);
  expect(await processedFrames(page)).toBe(held);
  await setHidden(false);
  await expect.poll(() => processedFrames(page)).toBeGreaterThan(held + 3);
  await button(page, "Stop").click();
  await expect(page.getByRole("status")).toContainText("part finished so far");
  expect((await playedResult(page)).duration).toBeLessThan(9);
});

test("a browser that cannot save videos says so", async ({ page, maker }) => {
  const source = await makeVideo(maker);
  await hideWebCodecs(page);
  await page.addInitScript(() => delete (window as any).MediaRecorder);
  await page.goto("/#/video");
  await choose(page, source);
  await expect(page.getByRole("alert")).toContainText("cannot save a new one");
});
