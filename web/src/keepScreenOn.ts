/**
 * Asks the browser not to turn the screen off. Phones stop a page when the screen
 * goes dark, which would interrupt a long video. Returns a function that ends it.
 */
export function keepScreenOn(): () => void {
  let wanted = true;
  let lock: WakeLockSentinel | undefined;
  const request = async () => {
    if (document.hidden) return;
    try {
      const granted = await navigator.wakeLock?.request("screen");
      if (wanted) lock = granted;
      else await granted?.release();
    } catch {
      // Not allowed, for example with a low battery. Everything else still works.
    }
  };
  // The browser ends the lock whenever the page is hidden.
  document.addEventListener("visibilitychange", request);
  void request();
  return () => {
    wanted = false;
    document.removeEventListener("visibilitychange", request);
    void lock?.release();
  };
}
