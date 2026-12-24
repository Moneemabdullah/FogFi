import { defineConfig } from "@playwright/test";

// Agents or developers can test at the same time by choosing different ports.
const port = Number(process.env.PORT ?? 5173);

// The offline tests need the production build instead of the development server.
// They have no screens of their own, so one size is enough.
const offlineTests = "pwa.spec.ts";
const size = (width: number, height: number) => ({ viewport: { width, height } });

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  // Several fog-removal engines at once would slow each other down.
  workers: 2,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${port}`,
    channel: "chrome", // the installed Chrome, which can also play and record video
  },
  projects: [
    {
      name: "phone",
      testIgnore: offlineTests,
      use: { ...size(375, 740), hasTouch: true },
    },
    { name: "tablet", testIgnore: offlineTests, use: size(768, 1024) },
    { name: "desktop", testIgnore: offlineTests, use: size(1280, 800) },
    { name: "offline", testMatch: offlineTests, use: size(1280, 800) },
  ],
  webServer: {
    // GitHub compiles the engine once for all test jobs and then sets SKIP_WASM.
    command: `${process.env.SKIP_WASM ? "" : "npm run wasm && "}npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    timeout: 180_000,
  },
});
