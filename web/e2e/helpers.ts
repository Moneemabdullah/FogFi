import { expect, type Page } from "@playwright/test";

/** Fails if anything is wider than the screen, which makes a phone page scroll sideways. */
export async function expectNoSidewaysScroll(page: Page) {
  const [content, screen] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(content, "page is wider than the screen").toBeLessThanOrEqual(screen);
}

/** Collects script errors. Check that the list is empty at the end of a test. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/**
 * Delays every engine request, so that a test can act while fog is being removed.
 * Without this it would depend on the speed of the computer. Call before opening the page.
 */
export async function slowEngine(page: Page, milliseconds: number) {
  await page.addInitScript((delay) => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: any[]) {
      if (args[0]?.settings) setTimeout(() => post.apply(this, args as any), delay);
      else post.apply(this, args as any);
    };
  }, milliseconds);
}
