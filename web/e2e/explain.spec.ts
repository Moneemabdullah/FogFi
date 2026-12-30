import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoSidewaysScroll, slowEngine } from "./helpers";

const PICTURES = [
  "Original",
  "Dark channel",
  "Rough fog map",
  "Smoothed fog map",
  "Fog removed",
  "Final result",
];

/** Opens a hazy scene: grey sky, hills that get darker, and a red square. */
async function openPhoto(page: Page, width = 900, height = 600) {
  await page.goto("/#/image");
  const base64 = await page.evaluate(
    ([width, height]) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "rgb(200 205 210)";
      context.fillRect(0, 0, width, height);
      for (let i = 0; i < 12; i++) {
        context.fillStyle = `rgb(${150 - i * 10} ${158 - i * 9} ${165 - i * 11})`;
        const top = height * (0.45 + 0.2 * Math.sin(i));
        context.fillRect((i * width) / 12, top, width / 12 + 1, height);
      }
      context.fillStyle = "rgb(200 60 60)";
      context.fillRect(0, 0, width / 4, height / 4);
      return canvas.toDataURL("image/png").split(",")[1];
    },
    [width, height],
  );
  await page.locator("input[type=file]").setInputFiles({
    name: "hills.png",
    mimeType: "image/png",
    buffer: Buffer.from(base64, "base64"),
  });
  await expect(page.getByRole("status")).toHaveText("Done.", { timeout: 60_000 });
}

const effect = (page: Page, name: string) => page.getByRole("button", { name });
const opener = (page: Page) => page.getByRole("button", { name: "How it works" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "How it works" });
const picture = (page: Page, name: string) =>
  dialog(page).getByRole("img", { name, exact: true });

/** How many different colours a coarse grid of sample points has. A blank picture has one. */
function colours(page: Page, name: string) {
  return picture(page, name).evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    if (!canvas.width) return 0;
    const context = canvas.getContext("2d")!;
    const found = new Set<string>();
    for (let y = 0.05; y < 1; y += 0.1) {
      for (let x = 0.05; x < 1; x += 0.1) {
        const { data } = context.getImageData(canvas.width * x, canvas.height * y, 1, 1);
        if (data[3] === 255) found.add(data.join());
      }
    }
    return found.size;
  });
}

let errors: string[];

test.beforeEach(({ page }) => {
  errors = collectErrors(page);
});

test.afterEach(async ({ page }) => {
  await expectNoSidewaysScroll(page);
  expect(errors).toEqual([]);
});

test("shows every step and the numbers for the user's photo", async ({ page }, info) => {
  await openPhoto(page);
  await effect(page, "Contrast").click();
  await effect(page, "Sharpen").click();
  await opener(page).click();
  await expect(dialog(page).getByRole("listitem").first()).toBeVisible({ timeout: 30_000 });

  for (const name of PICTURES) {
    await expect(picture(page, name)).toHaveJSProperty("width", 640);
    await expect(picture(page, name)).toHaveJSProperty("height", 427);
    expect(await colours(page, name), name).toBeGreaterThan(1);
  }
  await expect(picture(page, "Fog colour")).toBeVisible();
  await expect(dialog(page).getByText(/^RGB \d+, \d+, \d+$/)).toBeVisible();
  await expect(dialog(page).getByText("I = J·t + A·(1 − t)")).toBeVisible();
  await expect(dialog(page).getByText("Strength used: 85 %")).toBeVisible();

  const numbers = dialog(page).getByRole("region", { name: "Before and after in numbers" });
  await expect(numbers.getByTestId("contrast-after")).toHaveText(/^\d+\.\d$/);
  const levels = await dialog(page)
    .getByRole("heading")
    .evaluateAll((nodes) => nodes.map((node) => node.tagName).join(" "));
  expect(levels).toBe("H2 H3 H4 H4 H4 H4 H4 H4 H4 H3");

  const [content, visible] = await dialog(page).evaluate((node) => [
    node.scrollWidth,
    node.clientWidth,
  ]);
  expect(content, "dialog is wider than its window").toBeLessThanOrEqual(visible);
  await page.screenshot({ path: info.outputPath("top.png") });

  await numbers.scrollIntoViewIfNeeded();
  await dialog(page).evaluate((node) => node.scrollTo(0, node.scrollHeight));
  await expect(dialog(page).getByRole("button", { name: "Close" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("bottom.png") });
});

test("closes with the button, Escape and a click beside it", async ({ page }) => {
  await openPhoto(page, 300, 200);
  const closing = [
    () => dialog(page).getByRole("button", { name: "Close" }).click(),
    () => page.keyboard.press("Escape"),
    () => page.mouse.click(2, 2),
  ];
  for (const close of closing) {
    await opener(page).focus();
    await page.keyboard.press("Enter");
    await expect(picture(page, "Original")).toHaveJSProperty("width", 300); // never enlarged
    const canvas = (await picture(page, "Original").elementHandle())!;
    // A click on text must not close it.
    await dialog(page).getByText("the foggy photo").click();
    await expect(dialog(page)).toBeVisible();
    await close();
    await expect(dialog(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
    await expect
      .poll(() => canvas.evaluate((node) => (node as HTMLCanvasElement).width))
      .toBe(0);
  }
});

test("Escape leaves the settings behind the dialog open", async ({ page }) => {
  await openPhoto(page, 300, 200);
  await page.getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("complementary", { name: "Settings" });
  await expect(settings).toBeVisible();
  await opener(page).click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(settings).toBeVisible();
});

test("can be closed while it is still working", async ({ page }) => {
  await slowEngine(page, 1000);
  await openPhoto(page, 300, 200);
  await opener(page).click();
  await expect(dialog(page).getByRole("status")).toContainText("Calculating the steps");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
});

test("without effects there is no last step", async ({ page }, info) => {
  await openPhoto(page, 400, 900); // upright, as from a phone
  await opener(page).click();
  await expect(picture(page, "Fog removed")).toBeVisible({ timeout: 30_000 });
  await expect(picture(page, "Final result")).toHaveCount(0);
  await expect(dialog(page).getByText(/contrast is raised/)).toHaveCount(0);
  await dialog(page).evaluate((node) => node.scrollTo(0, 400));
  await page.screenshot({ path: info.outputPath("upright.png") });
});

test("a failing engine gives a message", async ({ page }, info) => {
  await page.addInitScript(() => {
    // The engine refuses this setting.
    const send = Worker.prototype.postMessage as (message: unknown, transfer: unknown) => void;
    Worker.prototype.postMessage = function (
      message: { kind?: string; settings: object },
      transfer: unknown,
    ) {
      if (message.kind === "explain") message.settings = { ...message.settings, omega: 5 };
      send.call(this, message, transfer);
    };
  });
  await openPhoto(page, 300, 200);
  await opener(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("The steps could not be shown");
  await expect(dialog(page).getByRole("list")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("error.png") });
});

test("a step can be compared with the photo and saved, without the window", async ({
  page,
}, info) => {
  await openPhoto(page);
  const view = (name: string) => page.getByRole("radio", { name, exact: true });
  await expect(view("Final result")).toBeChecked();
  await expect(view("Fog removed")).toHaveCount(0);
  const status = page.getByRole("status");
  await effect(page, "Contrast").click();
  await expect(view("Fog removed")).toBeVisible();

  for (const name of ["Dark channel", "Rough fog map", "Smoothed fog map", "Fog removed"]) {
    await view(name).check();
    const picture = page.getByRole("img", { name: `${name} photo`, exact: true });
    await expect(picture.locator("canvas")).toHaveJSProperty("width", 640);
    await expect(status).toHaveText("Done.");
  }
  await view("Dark channel").check();
  await page.screenshot({ path: info.outputPath("view.png") });
  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG" }).click();
  expect((await saving).suggestedFilename()).toBe("hills-dark-channel.png");

  // The step follows the settings: without any strength there is no fog in the map.
  await view("Rough fog map").check();
  await page.getByRole("slider", { name: "Strength" }).fill("0");
  await expect(status).toHaveText("Done.");
  const map = page.getByRole("img", { name: "Rough fog map photo" }).locator("canvas");
  await expect
    .poll(() =>
      map.evaluate((node) => {
        const context = (node as HTMLCanvasElement).getContext("2d")!;
        return context.getImageData(300, 300, 1, 1).data[0];
      }),
    )
    .toBe(255);

  // Without effects, the picture without fog is the final result.
  await view("Fog removed").check();
  await effect(page, "Contrast").click();
  await expect(view("Fog removed")).toHaveCount(0);
  await expect(view("Final result")).toBeChecked();
  await expect(page.getByRole("img", { name: "Enhanced photo" })).toBeVisible();
});
