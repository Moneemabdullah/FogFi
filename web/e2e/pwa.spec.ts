// Tests the production build: installing the app, using it offline and updating it.

import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview, type PreviewServer } from "vite";
import { collectErrors } from "./helpers";

const root = fileURLToPath(new URL("..", import.meta.url));
let folder: string;
let server: PreviewServer;
let address: string;

/** Builds the app like `npm run build`, marked with a number to tell versions apart. */
async function publish(version: number) {
  await build({
    root,
    logLevel: "error",
    build: { outDir: folder, emptyOutDir: true },
    plugins: [
      {
        name: "test-version",
        transformIndexHtml: (html) => html.replace("<html", `<html data-page="${version}"`),
        // Also lets the tests use the engine's worker without going through a screen.
        transform: (code, id) =>
          id.endsWith("/src/main.tsx")
            ? `${code}
               import { FogEngine } from "./engine/FogEngine";
               import { DEFAULT_SETTINGS } from "./settings";
               document.documentElement.dataset.script = "${version}";
               Object.assign(window, { FogEngine, DEFAULT_SETTINGS });`
            : undefined,
      },
    ],
  });
}

test.beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "fogfi-pwa-"));
  await publish(1);
  // Far from the development server's port. If it is taken, Vite uses the next free one.
  const port = Number(process.env.PORT ?? 5173) + 1000;
  server = await preview({
    root,
    logLevel: "error",
    build: { outDir: folder },
    preview: { port, strictPort: false },
  });
  address = server.resolvedUrls!.local[0];
});

test.afterEach(async () => {
  await server.close();
  await rm(folder, { recursive: true });
});

/** Opens the app and waits until its files are saved for offline use. */
async function open(page: Page) {
  await page.goto(address);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/** The version of the HTML and of the script. They must never differ. */
async function versions(page: Page) {
  await page.waitForFunction(() => document.documentElement.dataset.script);
  return page.evaluate(() => {
    const { page, script } = document.documentElement.dataset;
    return [page, script];
  });
}

/** Removes fog from a small picture in the worker, like the screens do. */
function runEngine(page: Page) {
  return page.evaluate(async () => {
    const { FogEngine, DEFAULT_SETTINGS } = window as any;
    const image = new ImageData(new Uint8ClampedArray(64 * 48 * 4).fill(200), 64, 48);
    const engine = new FogEngine();
    try {
      return (await engine.process(image, DEFAULT_SETTINGS)).image.width;
    } finally {
      engine.dispose();
    }
  });
}

/** Makes the browser look for a new version and waits until it is downloaded. */
function findUpdate(page: Page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
    while (!registration.waiting) await new Promise((done) => setTimeout(done, 50));
  });
}

test("Chrome accepts the app as installable", async ({ page }) => {
  await open(page);
  const chrome = await page.context().newCDPSession(page);

  const { errors, data } = await chrome.send("Page.getAppManifest");
  expect(errors).toEqual([]);
  const manifest = JSON.parse(data!);
  expect(manifest).toMatchObject({ short_name: "FogFi", start_url: "/", display: "standalone" });

  const { installabilityErrors } = await chrome.send("Page.getInstallabilityErrors");
  // Playwright's windows are private ones, where Chrome never installs apps.
  expect(installabilityErrors.map((error) => error.errorId)).toEqual(["in-incognito"]);

  const icons = manifest.icons.map((icon: { src: string; sizes: string; purpose?: string }) => [
    icon.src,
    icon.sizes,
    icon.purpose ?? "any",
  ]);
  expect(icons).toEqual([
    ["/icons/icon-192.png", "192x192", "any"],
    ["/icons/icon-512.png", "512x512", "any"],
    ["/icons/icon-maskable-512.png", "512x512", "maskable"],
  ]);
  const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  for (const [src, size] of [...icons, [apple, "180x180"]]) {
    const real = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return `${image.naturalWidth}x${image.naturalHeight}`;
    }, src);
    expect(real, src).toBe(size);
  }
});

test("the app and the Rust engine work without a network connection", async ({ page }) => {
  const errors = collectErrors(page);
  await open(page);
  // Works right after the first visit, before any reload.
  await server.close();
  await page.context().setOffline(true);
  expect(await runEngine(page)).toBe(64);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: /^Remove fog/ })).toBeVisible();
  expect(await runEngine(page)).toBe(64);
  await page.getByRole("button", { name: "About" }).click();
  await expect(page.getByTestId("engine-version")).toHaveText(/^\d+\.\d+\.\d+$/);

  // A new tab, opened from the address bar.
  const second = await page.context().newPage();
  await second.goto(address);
  await expect(second.getByRole("heading", { level: 1, name: /^Remove fog/ })).toBeVisible();
  expect(errors).toEqual([]);
});

/** The service worker itself, and files that only other websites read. */
const NOT_SAVED = ["sw.js", "robots.txt", "sitemap.xml", "social.jpg"];

test("only the app's own files are saved, never pictures", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const picture = URL.createObjectURL(new Blob(["picture"], { type: "image/png" }));
    await fetch(picture);
    await fetch("/not-part-of-the-app.png");
  });
  await page.reload();
  const saved = await page.evaluate(async () => {
    const names = await caches.keys();
    const requests = await Promise.all(names.map(async (n) => (await caches.open(n)).keys()));
    return requests.flat().map((request) => new URL(request.url).pathname);
  });

  const built = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = built
    .filter((file) => file.isFile() && !NOT_SAVED.includes(file.name))
    .map((file) => join(file.parentPath, file.name).slice(folder.length))
    .map((path) => (path === "/index.html" ? "/" : path));
  expect(saved.sort()).toEqual(files.sort());
  expect(saved.filter((path) => path.endsWith(".wasm"))).toHaveLength(1);
  expect(saved.filter((path) => path.includes("/worker-"))).toHaveLength(1);
});

test("an update waits while the app is in use and starts with a reload", async ({ page }) => {
  await open(page);
  expect(await versions(page)).toEqual(["1", "1"]);
  await page.evaluate(() => Object.assign(window, { untouched: true }));

  await publish(2);
  await findUpdate(page);
  // The open page was not reloaded, and the old engine still starts although
  // its files are no longer on the server.
  expect(await page.evaluate(() => (window as any).untouched)).toBe(true);
  expect(await runEngine(page)).toBe(64);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-script", "2");
  expect(await versions(page)).toEqual(["2", "2"]);
  expect(await runEngine(page)).toBe(64);
  // The old files are gone.
  expect(await page.evaluate(() => caches.keys())).toHaveLength(1);
});

test("an update does not disturb a second tab", async ({ page }) => {
  await open(page);
  const second = await page.context().newPage();
  await open(second);
  await publish(2);
  await findUpdate(page);

  await page.reload();
  expect(await versions(page)).toEqual(["1", "1"]);
  expect(await runEngine(second)).toBe(64);

  // Opening one more tab is no reason to switch either.
  await page.close();
  const third = await second.context().newPage();
  await third.goto(address);
  expect(await versions(third)).toEqual(["1", "1"]);
  expect(await runEngine(second)).toBe(64);
});

test("an update starts after all tabs have been closed", async ({ page }) => {
  await open(page);
  const context = page.context();
  await publish(2);
  await findUpdate(page);
  await page.goto("about:blank"); // leaves the app, but keeps the browser open

  await expect(async () => {
    const next = await context.newPage();
    await next.goto(address);
    const found = await versions(next);
    await next.close();
    expect(found).toEqual(["2", "2"]);
  }).toPass({ timeout: 10_000 });
});

test("a damaged download keeps the working version", async ({ page }) => {
  await open(page);
  await publish(2);
  // As if the server changed again while the browser was downloading.
  const script = await readFile(join(folder, "sw.js"), "utf8");
  const file = script.match(/\/assets\/index-[^"]+\.js/)![0];
  await rm(join(folder, file));

  const state = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const found = new Promise<ServiceWorker>((resolve) =>
      registration.addEventListener("updatefound", () => resolve(registration.installing!)),
    );
    await registration.update().catch(() => {});
    const worker = await found;
    while (worker.state === "installing") await new Promise((done) => setTimeout(done, 50));
    return worker.state;
  });
  expect(state).toBe("redundant");
  await page.reload();
  expect(await versions(page)).toEqual(["1", "1"]);
  expect(await runEngine(page)).toBe(64);
});
