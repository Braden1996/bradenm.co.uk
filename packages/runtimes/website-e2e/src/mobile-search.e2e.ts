import { devices, expect, test, type Page } from "@playwright/test";

test.use({ ...devices["iPhone 15 Pro Max"], defaultBrowserType: "chromium" });

function searchBounds(page: Page) {
  return page.locator("[data-room-toolbar]").evaluate((toolbar) => {
    const bounds = toolbar.getBoundingClientRect();
    return {
      middle: bounds.left + bounds.width / 2,
      bottom: bounds.bottom,
      viewportMiddle: innerWidth / 2,
      viewportBottom: innerHeight,
    };
  });
}

test("mobile search stays within thumb reach while browsing and filtering the shelf", async ({ page }) => {
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  const initial = await searchBounds(page);
  const books = page.locator("[data-book-card]:not([hidden])");
  const total = await books.count();
  expect(initial.middle).toBeCloseTo(initial.viewportMiddle, 0);
  expect(initial.viewportBottom - initial.bottom).toBeGreaterThanOrEqual(16);
  expect(initial.viewportBottom - initial.bottom).toBeLessThan(40);

  await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(800);
  expect((await searchBounds(page)).bottom).toBe(initial.bottom);
  const input = page.getByRole("searchbox", { name: "Search the shelf" });
  await input.fill("zzzzzzzzzz");
  await expect(page.getByText("No sign of “zzzzzzzzzz”")).toBeVisible();
  await input.press("Enter");
  await expect(input).not.toBeFocused();
  const clear = page.getByRole("button", { name: "Clear search", exact: true }).first();
  await expect(clear).toBeVisible();
  const bounds = await clear.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await clear.tap();
  await expect(input).toHaveValue("");
  await expect(books).toHaveCount(total);
  await page.getByRole("button", { name: "Leave search", exact: true }).tap();
  await expect(input).not.toBeFocused();
});

test("the floating search clears a keyboard-sized visual viewport and returns after blur", async ({ page }) => {
  await page.goto("/bookshelf");
  const input = page.getByRole("searchbox", { name: "Search the shelf" });
  await input.tap();
  // Desktop runners do not show a software keyboard. Exercise the browser's
  // visual viewport event with its reduced visible area while keeping layout fixed.
  const keyboardTop = await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("The floating search needs a visual viewport");
    const height = innerHeight - 320;
    Object.defineProperty(viewport, "height", { configurable: true, value: height });
    viewport.dispatchEvent(new Event("resize"));
    return height;
  });
  expect((await searchBounds(page)).bottom).toBeLessThanOrEqual(keyboardTop - 16);
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(input).toBeFocused();
  await input.press("Enter");
  // The control must not move out from under a pointer while the keyboard closes.
  expect((await searchBounds(page)).bottom).toBeLessThanOrEqual(keyboardTop - 16);
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    Object.defineProperty(viewport, "height", { configurable: true, value: innerHeight });
    viewport.dispatchEvent(new Event("resize"));
  });
  const blurred = await searchBounds(page);
  expect(blurred.viewportBottom - blurred.bottom).toBe(16);
});

test("what iOS leaves behind after the keyboard does not move the search with the page", async ({ page }) => {
  await page.goto("/bookshelf");
  const input = page.getByRole("searchbox", { name: "Search the shelf" });
  const resting = await searchBounds(page);
  const report = (missing: number) =>
    page.evaluate((lost) => {
      const viewport = window.visualViewport;
      if (!viewport) throw new Error("The floating search needs a visual viewport");
      Object.defineProperty(viewport, "height", { configurable: true, value: innerHeight - lost });
      viewport.dispatchEvent(new Event("scroll"));
    }, missing);
  await input.tap();
  await report(320);
  expect((await searchBounds(page)).bottom).toBeLessThan(resting.bottom);
  await input.press("Enter");
  // iOS 26 goes on reporting a window 24 pixels short.
  await report(24);
  expect((await searchBounds(page)).bottom).toBe(resting.bottom);
});

test("a tapped suggestion fits above the search, answers and puts the keyboard away", async ({ page }) => {
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  const input = page.getByRole("searchbox", { name: "Search the shelf" });
  await input.tap();
  const suggestion = page.getByRole("button", { name: "the 1960s" });
  const bounds = await suggestion.boundingBox();
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await suggestion.tap();
  await expect(input).toHaveValue("the 1960s");
  await expect(input).not.toBeFocused();
  await expect(page.locator("[data-shelf-answer]")).toHaveText(/books from the 1960s$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a narrow mobile search fits the viewport and stays hidden in the about room", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/bookshelf");
  const bounds = await page.locator("[data-room-toolbar]").boundingBox();
  expect(bounds?.x).toBeGreaterThanOrEqual(16);
  expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(304);
  await page.getByRole("link", { name: "About", exact: true }).click();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "letter");
  await expect(page.getByRole("searchbox", { name: "Search the shelf" })).toBeHidden();
});
