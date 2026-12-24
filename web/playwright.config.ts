import { defineConfig } from "@playwright/test";

// Agents or developers can test at the same time by choosing different ports.
const port = Number(process.env.PORT ?? 5173);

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
    { name: "phone", use: { viewport: { width: 375, height: 740 }, hasTouch: true } },
    { name: "tablet", use: { viewport: { width: 768, height: 1024 } } },
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: `npm run wasm && npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    timeout: 180_000,
  },
});
