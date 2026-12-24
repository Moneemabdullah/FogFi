import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { serviceWorker } from "./pwa/plugin.ts";

export default defineConfig({
  plugins: [react(), serviceWorker()],
});
