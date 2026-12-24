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
