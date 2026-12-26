// The service worker: a script that the browser keeps between visits. It saves
// the app's own files, so that FogFi also opens without a network connection.
//
// pwa/plugin.ts fills in the two placeholders during `npm run build`.
//
// Only the files in FILES are ever stored. Pictures and videos never get here:
// the page reads them directly from the device, without a network request.

/** Changes whenever any file of the app changes. */
const VERSION = "__VERSION__";
/** The address of every file of the app, with the checksum of its content. */
const FILES = new Map("__FILES__");

const UPDATING = `<!doctype html><html lang="en"><title>FogFi</title>
<meta name="viewport" content="width=device-width">
<body style="background: #f6f7f3; color: #1c1e16; font-family: system-ui">
<p role="status">Updating FogFi…</p>`;

const PREFIX = "fogfi-";
const CACHE = PREFIX + VERSION;

/** True once the next version has been asked to take over. */
let leaving = false;

// Download everything or nothing. If one file is missing, or its checksum shows
// that it belongs to another version, the installation fails and the browser
// tries again later. Until then the current version keeps working.
self.addEventListener("install", (event) => {
  const requests = [...FILES].map(
    ([url, integrity]) => new Request(url, { integrity, cache: "no-cache" }),
  );
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

// A new version normally waits here until every FogFi tab is closed. Therefore
// an open page never gets files from two versions, and no work is interrupted.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      }
      // Makes the very first visit work offline too, without a reload.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "take-over") event.waitUntil(self.skipWaiting());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  const url = pathname === "/index.html" ? "/" : pathname;
  // Anything that is not part of the app is none of our business.
  if (request.method !== "GET" || origin !== location.origin || !FILES.has(url)) return;

  event.respondWith(request.mode === "navigate" ? openPage(request, url) : load(request, url));
});

async function load(request, url) {
  const cache = await caches.open(CACHE);
  // The browser may have deleted the files to free space, so keep a way out.
  return (await cache.match(url, { ignoreVary: true })) ?? fetch(request);
}

async function openPage(request, url) {
  const next = self.registration.waiting;
  if (next && (leaving || (await isOnlyTabReloading(request)))) {
    leaving = true;
    next.postMessage("take-over");
    // A page that loads again at once, now from the new version. Seen for about a second.
    return new Response(UPDATING, {
      headers: { "Content-Type": "text/html; charset=utf-8", Refresh: "0" },
    });
  }
  return load(request, url);
}

/**
 * A page that the user reloads has nothing left to lose, so this is a safe moment
 * to update, unless a second tab is open that could be processing a video.
 *
 * Browsers without `isReloadNavigation` update when all tabs have been closed.
 */
async function isOnlyTabReloading(request) {
  if (!request.isReloadNavigation) return false;
  const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return tabs.length === 1;
}
