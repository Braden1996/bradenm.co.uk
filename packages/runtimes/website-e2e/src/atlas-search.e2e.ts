import { expect, test, type Page } from "@playwright/test";

import { warmAtlas } from "./testing/atlas";
import { BOOK_COUNT, searchMatchCount } from "./testing/catalogue";
const atlasSelector = "[data-atlas]";
const visibleSelector = "[data-book-card]:not([hidden])";
async function settled(page: Page) {
  await expect(page.locator(atlasSelector)).not.toHaveAttribute("data-atlas-arranging");
}
function centers(page: Page) {
  return page.locator(`${visibleSelector} [data-book-open]`).evaluateAll((buttons) =>
    buttons.map((button) => {
      const bounds = button.getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    }),
  );
}

async function focusDuringArrangement(page: Page, pickedIndex: number | null = null) {
  await page.locator(atlasSelector).evaluate((atlas: HTMLElement, index) => {
    const search = document.querySelector<HTMLInputElement>("[data-search-input]");
    const book = index === null ? null : document.querySelectorAll<HTMLButtonElement>("[data-book-open]")[index];
    if (!search || (index !== null && !book)) throw new Error("Missing search interaction target");
    return new Promise<void>((resolve, reject) => {
      // Observe the short transition in the page before another automation round trip can miss it.
      const observer = new MutationObserver(() => {
        if (atlas.dataset["atlasArranging"] !== "true") return;
        observer.disconnect();
        clearTimeout(timeout);
        // Picking here guarantees that the book is selected while the arrangement is still moving.
        book?.click();
        resolve();
      });
      const timeout = window.setTimeout(() => {
        observer.disconnect();
        reject(new Error("Search focus did not start an atlas arrangement within 10 seconds"));
      }, 10_000);
      observer.observe(atlas, { attributes: true, attributeFilter: ["data-atlas-arranging"] });
      search.focus();
    });
  }, pickedIndex);
}

test("focus gathers the live table into rows and an empty blur restores the scatter", async ({ page }) => {
  await page.goto("/bookshelf");
  const atlas = page.locator(atlasSelector);
  await warmAtlas(page);
  await expect(atlas).toHaveAttribute("data-atlas-ready", "true");
  const original = await centers(page);
  await focusDuringArrangement(page);
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "rows");
  await settled(page);
  const rows = await centers(page);
  expect(rows[0]?.y).toBeCloseTo(rows[1]?.y ?? -1, 1);
  expect(rows[0]?.y).toBeCloseTo(rows[2]?.y ?? -1, 1);
  expect(rows).not.toEqual(original);
  await page.screenshot({ path: "artifacts/atlas/search-focused.png" });
  await page.locator("[data-search-input]").blur();
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "scattered");
  await settled(page);
  const restored = await centers(page);
  for (const [index, point] of restored.entries()) {
    expect(point.x).toBeCloseTo(original[index]?.x ?? -1, 1);
    expect(point.y).toBeCloseTo(original[index]?.y ?? -1, 1);
  }
  const frames = await atlas.getAttribute("data-atlas-frames");
  await page.waitForTimeout(350);
  expect(await atlas.getAttribute("data-atlas-frames")).toBe(frames);
});

test("rapid queries keep relevance order through inspection, clear and keyboard navigation", async ({ page }) => {
  await page.goto("/bookshelf");
  const atlas = page.locator(atlasSelector);
  const search = page.locator("[data-search-input]");
  await warmAtlas(page);
  await expect(atlas).toHaveAttribute("data-atlas-ready", "true");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await search.fill("wo");
  await search.fill("world");
  await expect(page.locator(visibleSelector)).toHaveCount(searchMatchCount("world"));
  await settled(page);
  await expect.poll(async () => Number(await atlas.getAttribute("data-atlas-textures"))).toBeGreaterThan(1);
  const first = page.locator(`${visibleSelector} [data-book-open]`).first();
  await expect(first).toHaveAccessibleName(/^The World: A Family History/);
  await page.screenshot({ path: "artifacts/atlas/search-ranked.png" });
  await first.click();
  await expect(page.locator("[data-book-inspector]")).toBeVisible();
  await expect(page.locator("[data-inspect-title]")).toHaveText("The World: A Family History");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-book-inspector]")).not.toBeVisible();
  await expect(first).toBeFocused();
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "rows");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(`${visibleSelector} [data-book-open]`).nth(1)).toBeFocused();
  await search.fill("");
  await expect(page.locator(visibleSelector)).toHaveCount(BOOK_COUNT);
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "rows");
  await search.fill("not-a-book-923784");
  await expect(page.locator(visibleSelector)).toHaveCount(0);
  await search.fill("world");
  await expect(page.locator(visibleSelector)).toHaveCount(searchMatchCount("world"));
  await settled(page);
  expect(errors).toEqual([]);
});

test("a book picked up mid-transition returns safely before the layout continues", async ({ page }) => {
  await page.goto("/bookshelf");
  const atlas = page.locator(atlasSelector);
  await warmAtlas(page);
  await expect(atlas).toHaveAttribute("data-atlas-ready", "true");
  const book = page.locator("[data-book-open]").nth(20);
  await focusDuringArrangement(page, 20);
  const dialog = page.locator("[data-book-inspector]");
  await expect(dialog).toHaveAttribute("data-inspector-ready", "true");
  await settled(page);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(book).toBeFocused();
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "scattered");
  await settled(page);
  await expect(atlas).toHaveAttribute("data-atlas-models", String(BOOK_COUNT));
  await expect(page.locator("[data-book-card][data-picked]")).toHaveCount(0);
  await expect(book).toBeInViewport();
});

test("the shelf answers for colours, decades and lengths, and says what it found", async ({ page }) => {
  // The printed table answers at once, and is laid out exactly as the live one.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  const search = page.locator("[data-search-input]");
  const answer = page.locator("[data-shelf-answer]");
  const suggestions = page.getByRole("group", { name: "Things to ask the shelf" });
  await expect(suggestions).toBeHidden();
  await search.focus();
  for (const name of await suggestions.getByRole("button").allTextContents()) {
    await search.fill("");
    await suggestions.getByRole("button", { name: name.trim() }).click();
    await expect(search).toHaveValue(name.trim());
    await expect(search).toBeFocused();
    await expect(suggestions).toBeHidden();
    await expect(answer).toHaveText(/^(All )?\d+ /);
    await expect(page.locator(visibleSelector)).not.toHaveCount(0);
  }
  await search.fill("the 1960s");
  await expect(answer).toHaveText(/books from the 1960s$/);
  await settled(page);
  const dates = await page
    .locator(`${visibleSelector} .atlas-book__caption`)
    .evaluateAll((captions) => captions.map((caption) => Number(caption.getAttribute("data-found-for"))));
  expect(dates.every((year) => year >= 1960 && year < 1970)).toBe(true);
  expect(dates).toEqual(dates.toSorted((a, b) => a - b));
  await search.fill("no-such-title-123");
  await expect(answer).toBeHidden();
  await expect(page.locator("[data-empty-state]")).toBeVisible();
});

test("captions sit under their books, inside the table and clear of one another", async ({ page }) => {
  // The printed table answers at once, and is laid out exactly as the live one.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  for (const [query, answer, width, height] of [
    ["peterson", /Peterson$/, 1350, 940],
    ["world", /“world”$/, 1350, 940],
    ["the 1960s", /from the 1960s$/, 900, 700],
    ["fantasy", /fantasy books$/, 1600, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.locator("[data-search-input]").fill(query);
    await expect(page.locator("[data-shelf-answer]")).toHaveText(answer);
    await expect(page.locator(atlasSelector)).toHaveAttribute("data-atlas-captioned", "");
    const boxes = await page
      .locator(`${visibleSelector} :is(.atlas-book__button, .atlas-book__caption)`)
      .evaluateAll((elements) =>
        elements.map((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          return { left, right, top, bottom };
        }),
      );
    const stage = await page.locator("[data-atlas-stage]").evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    });
    for (const [index, box] of boxes.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(stage.left);
      expect(box.right).toBeLessThanOrEqual(stage.right);
      expect(box.top).toBeGreaterThanOrEqual(stage.top);
      expect(box.bottom).toBeLessThanOrEqual(stage.bottom);
      for (const other of boxes.slice(index + 1))
        expect(
          box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top,
        ).toBe(true);
    }
  }
});

test("Enter and the arrows carry a search over to the books", async ({ page }) => {
  await page.goto("/bookshelf");
  await warmAtlas(page);
  const search = page.locator("[data-search-input]");
  const buttons = page.locator(`${visibleSelector} [data-book-open]`);
  await search.fill("world");
  await search.press("ArrowDown");
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("neuromancer");
  await search.press("Enter");
  await expect(page.locator("[data-book-inspector]")).toBeVisible();
  await expect(page.locator("[data-inspect-title]")).toHaveText("Neuromancer");
});

test("reduced motion ranks the printed books immediately and preserves the mobile grid", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/bookshelf");
  const atlas = page.locator(atlasSelector);
  await page.locator("[data-search-input]").fill("world");
  await expect(page.locator(visibleSelector)).toHaveCount(searchMatchCount("world"));
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "rows");
  await settled(page);
  await expect(atlas).not.toHaveAttribute("data-atlas-ready");
  await expect(page.locator(`${visibleSelector} [data-book-open]`).first()).toHaveAccessibleName(
    /^The World: A Family History/,
  );
  await page.screenshot({ path: "artifacts/atlas/search-printed.png" });
  await page.locator("[data-search-input]").fill("");
  await page.locator("[data-atlas-scroll]").focus();
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "scattered");
  await page.keyboard.press("+");
  await expect(atlas).toHaveAttribute("data-atlas-arrangement", "scattered");
  await expect.poll(async () => Number(await atlas.getAttribute("data-atlas-zoom"))).toBeGreaterThan(1);
  await page.locator("[data-search-input]").fill("world");
  await expect(page.locator(visibleSelector)).toHaveCount(searchMatchCount("world"));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(atlas).toHaveAttribute("data-atlas-mode", "grid");
  await expect(page.locator("[data-book-grid]")).toHaveCSS("display", "grid");
  await page.screenshot({ path: "artifacts/atlas/search-mobile.png" });
  await page.locator(`${visibleSelector} [data-book-open]`).first().click();
  await expect(page.locator("[data-book-inspector]")).toBeVisible();
});
