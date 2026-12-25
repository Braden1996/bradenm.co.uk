import { expect, test } from "@playwright/test";

import { bookButton } from "./testing/catalogue";

test.use({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true });

for (const reducedMotion of [false, true]) {
  test(`mobile inspection closes promptly and keeps the browsing position${reducedMotion ? " with reduced motion" : ""}`, async ({
    page,
  }) => {
    if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/bookshelf");
    await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
    const book = page.locator("[data-book-open]").nth(20);
    await book.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const position = await page.evaluate(() => scrollY);
    expect(position).toBeGreaterThan(500);
    const dialog = page.locator("[data-book-inspector]");

    // Close during entrance, then immediately reopen the same book; no delayed work can reopen it.
    for (let attempt = 0; attempt < 3; attempt++) {
      await book.tap();
      await expect(dialog).toBeVisible();
      const closed = await dialog.evaluate((element: HTMLDialogElement) => {
        const started = performance.now();
        const finished = new Promise<number>((resolve) => {
          const observer = new MutationObserver(() => {
            if (element.open) return;
            observer.disconnect();
            resolve(performance.now() - started);
          });
          observer.observe(element, { attributes: true, attributeFilter: ["open"] });
        });
        element.dispatchEvent(new Event("cancel", { cancelable: true }));
        return finished;
      });
      expect(closed).toBeLessThan(400);
      await expect(book).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBeCloseTo(position, 0);
      await expect(page.locator("[data-book-card][data-picked]")).toHaveCount(0);
    }
  });
}

test("mobile inspection shows cached artwork and metadata while details are delayed", async ({ page }) => {
  const response = Promise.withResolvers<void>();
  await page.route("**/bookshelf/details.json", async (route) => {
    await response.promise;
    await route.continue();
  });
  try {
    await page.goto("/bookshelf");
    const first = bookButton(page, "12 Rules for Life");
    await first.locator("img").evaluate((image: HTMLImageElement) => image.decode());
    await first.tap();
    const dialog = page.locator("[data-book-inspector]");
    await expect(dialog.locator("[data-inspect-cover]")).toBeVisible();
    expect(
      await dialog
        .locator("[data-inspect-cover]")
        .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
    ).toBe(true);
    await expect(dialog.locator("[data-inspect-facts]")).toContainText("448");
    await expect(dialog.getByRole("button", { name: "Show books in Psychology" })).toBeVisible();
    await page.touchscreen.tap(8, 8);
    await expect(dialog).not.toBeVisible();
    response.resolve();
    await expect(dialog).not.toBeVisible();
    await expect(first).toBeFocused();
  } finally {
    response.resolve();
  }
});

test("a lifted book whose 3D cannot load is read from its full flat cover", async ({ page }) => {
  await page.route(/atlas-renderer[^?]*\.(?:js|ts)(?:\?|$)/, (route) => route.abort());
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  const book = bookButton(page, "12 Rules for Life");
  const dialog = page.locator("[data-book-inspector]");
  await book.tap();
  await expect(page.locator("[data-atlas]")).toHaveAttribute("data-atlas-unavailable", "true", { timeout: 25_000 });
  const cover = dialog.locator("[data-inspect-cover]");
  await expect(cover).toBeVisible();
  await expect(cover).toHaveAttribute("src", /\/bookshelf\/covers\//);
  await page.touchscreen.tap(8, 8);
  await expect(dialog).toBeHidden();
  await expect(book).toBeFocused();
});

test("a browser that cannot show the shelf's pictures is given flat covers", async ({ page }) => {
  await page.route("**/bookshelf/atlas/*-standing.*", (route) => route.abort());
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  const picture = bookButton(page, "12 Rules for Life").locator("img");
  await expect(picture).toHaveAttribute("src", /\/bookshelf\/covers\//);
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});
