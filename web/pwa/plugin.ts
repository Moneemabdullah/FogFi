import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** Writes dist/sw.js, the service worker with the list of all files of this build. */
export function serviceWorker(): Plugin {
  return {
    name: "fogfi-service-worker",
    apply: "build",
    // Runs when all files are in the output folder, including those from public/.
    writeBundle({ dir }) {
      if (!dir) return;
      const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((file) => statSync(join(dir, file)).isFile())
        .map((file) => file.replaceAll("\\", "/"))
        // The app never needs these. The last three are for other websites.
        .filter((file) => !["sw.js", "robots.txt", "sitemap.xml", "social.jpg"].includes(file))
        .sort()
        .map((file) => [
          file === "index.html" ? "/" : `/${file}`,
          `sha256-${sha256(readFileSync(join(dir, file))).digest("base64")}`,
        ]);

      const source = readFileSync(new URL("./service-worker.js", import.meta.url), "utf8");
      // The script itself counts too: a change in it is also a new version.
      const version = sha256(source + JSON.stringify(files)).digest("hex").slice(0, 12);
      writeFileSync(
        join(dir, "sw.js"),
        source
          .replace('"__VERSION__"', () => JSON.stringify(version))
          .replace('"__FILES__"', () => JSON.stringify(files, null, 2)),
      );
    },
  };
}

function sha256(content: string | Buffer) {
  return createHash("sha256").update(content);
}
