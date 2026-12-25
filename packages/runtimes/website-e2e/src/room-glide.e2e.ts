import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const shelf = '[data-about-room="bookshelf"]';
const letter = '[data-about-room="letter"]';

async function settledRoom(page: Page, room: "letter" | "bookshelf") {
  const stage = page.locator("[data-about-rooms]");
  await expect(stage).toHaveAttribute("data-room", room);
  await expect(stage).not.toHaveAttribute("data-scrub");
  await expect(stage).not.toHaveAttribute("aria-busy");
}

/** Freeze every glide at its first moment, so what it starts from can be measured. */
async function holdGlides(page: Page) {
  await page.evaluate(() => {
    const stage = document.querySelector("[data-about-rooms]");
    if (!stage) throw new Error("Missing rooms");
    // Runs once the click has been handled, before anything of the glide is painted.
    new MutationObserver(() => {
      for (const room of document.querySelectorAll("[data-room-transition] [data-about-room]")) {
        for (const animation of room.getAnimations()) animation.pause();
      }
    }).observe(stage, { attributeFilter: ["data-room-transition"] });
  });
}

function tab(page: Page, name: "About" | "Bookshelf") {
  return page.getByRole("link", { name, exact: true });
}

test("a phone has the shelf ready, but out of reach, before its tab is touched", async ({ page }) => {
  let fetches = 0;
  page.on("request", (request) => {
    if (request.resourceType() === "fetch" && new URL(request.url()).pathname === "/bookshelf") fetches += 1;
  });
  await page.goto("/");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  await expect(page.locator(shelf)).toHaveCSS("content-visibility", "hidden");
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(height).toBeLessThan(3000);
  await expect(page.locator("[data-search-input]")).toBeHidden();
  await tab(page, "Bookshelf").tap();
  await settledRoom(page, "bookshelf");
  await expect(page.locator(shelf)).toHaveCSS("content-visibility", "visible");
  expect(fetches).toBe(1);
});

test("the room being left stays where the reader was, and the new one starts at its top", async ({ page }) => {
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  await page.evaluate(() => {
    window.scrollTo(0, 2400);
  });
  await holdGlides(page);
  const book = page.locator("[data-book-open]").nth(45);
  const before = await book.boundingBox();
  await tab(page, "About").tap();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room-transition", "glide");
  const after = await book.boundingBox();
  if (!before || !after) throw new Error("The book must be on the page before and during the change");
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  // Anything but these two would tie the motion to the page's own scripts and layout.
  const moving = await page.evaluate(() => [
    ...new Set(
      document
        .getAnimations()
        .flatMap(({ effect }) =>
          effect instanceof KeyframeEffect && effect.target?.matches("[data-about-room]") ? effect.getKeyframes() : [],
        )
        .flatMap(({ offset: _o, computedOffset: _c, easing: _e, composite: _m, ...moved }) => Object.keys(moved)),
    ),
  ]);
  expect(moving.toSorted()).toEqual(["opacity", "transform"]);
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.play();
  });
  await settledRoom(page, "letter");
  await expect(page.locator(letter)).toHaveCSS("opacity", "1");
});

test("changing one's mind mid-way lands in the room asked for last", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  await page.evaluate(() => {
    document.querySelector<HTMLAnchorElement>('[data-site-menu-path="/bookshelf"]')?.click();
    window.setTimeout(() => {
      document.querySelector<HTMLAnchorElement>('[data-site-menu-path="/"]')?.click();
    }, 120);
  });
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
  await settledRoom(page, "letter");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(letter)).toHaveCSS("opacity", "1");
  await expect(page.locator(letter)).toHaveCSS("transform", "none");
  await expect(page.locator(letter)).toHaveCSS("position", "relative");
});
