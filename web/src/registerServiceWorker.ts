// Lets the app open without a network connection. See pwa/service-worker.js.
// `npm run dev` has no service worker, because saved files would hide your edits.

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  // Wait for the page, so that saving the files does not slow down the first visit.
  addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js");
      // The browser looks for a new version when the app is opened. An installed
      // app can stay open for days, so also look when the user returns to it.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {});
      });
    } catch (error) {
      // The app works without it, only not offline.
      console.warn("FogFi will not be available offline:", error);
    }
  });
}
