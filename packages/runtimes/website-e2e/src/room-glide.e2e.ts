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

for (const [route, other] of [
  ["/", shelf],
  ["/bookshelf", letter],
] as const) {
  test(`making the other room ready behind ${route} repeats no rule that restyles the page`, async ({ page }) => {
    await page.goto(route);
    await expect(page.locator(other)).toBeAttached();
    const rules = await page.evaluate(() =>
      Array.from(document.styleSheets, (sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText)),
    );
    const served = new Set(rules.slice(0, -1).flat());
    const adopted = rules.at(-1) ?? [];
    expect(adopted.length).toBeGreaterThan(0);
    expect(adopted.filter((rule) => served.has(rule))).toEqual([]);
    // Registering a property restyles every element. One that either room needs belongs in theme.css.
    expect(adopted.filter((rule) => rule.startsWith("@property"))).toEqual([]);
  });
}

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
  // Nothing on the page may shift while the rooms change, so they only fade.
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
  expect(moving).toEqual(["opacity"]);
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

/** A finger on a tab, by its own events: Safari sends no click for a tap that stops the page scrolling. */
async function touchTab(page: Page, name: "About" | "Bookshelf", slide = 0) {
  await tab(page, name).evaluate((link, distance) => {
    const { x, y } = link.getBoundingClientRect();
    const finger = {
      bubbles: true,
      clientX: x + 5,
      clientY: y + 5,
      isPrimary: true,
      pointerId: 7,
      pointerType: "touch",
    };
    link.dispatchEvent(new PointerEvent("pointerdown", finger));
    document.documentElement.dataset["pressed"] = link.getAttribute("aria-current") ?? "";
    link.dispatchEvent(new PointerEvent("pointerup", { ...finger, clientX: x + 5 + distance }));
  }, slide);
}

test("a tab answers the finger itself, without waiting for a click", async ({ page }) => {
  await page.goto("/");
  await touchTab(page, "Bookshelf");
  await expect(page.locator("html")).toHaveAttribute("data-pressed", "page");
  await settledRoom(page, "bookshelf");
  await touchTab(page, "About", 60);
  await expect(page.locator("html")).toHaveAttribute("data-pressed", "page");
  await expect(tab(page, "Bookshelf")).toHaveAttribute("aria-current", "page");
  await settledRoom(page, "bookshelf");
});

test("the click that follows a tap does not ask again", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    let starts = 0;
    document.addEventListener("site:room-change", (event) => {
      if (event instanceof CustomEvent && JSON.stringify(event.detail).includes("start")) starts += 1;
      document.documentElement.dataset["starts"] = String(starts);
    });
  });
  await tab(page, "Bookshelf").tap();
  await settledRoom(page, "bookshelf");
  await tab(page, "About").tap();
  await settledRoom(page, "letter");
  await expect(page.locator("html")).toHaveAttribute("data-starts", "2");
});

test("the shelf is laid out soon after the page, and leaves its pictures and scripts for later", async ({ page }) => {
  const heavy: string[] = [];
  page.on("request", (request) => {
    if (/\/bookshelf\/covers\/|\/_astro\/bookshelf\./.test(request.url())) heavy.push(request.url());
  });
  await page.goto("/");
  await expect(page.locator(shelf)).toBeAttached();
  await expect(page.locator(`${shelf} [popover]`)).toHaveCount(0);
  expect(heavy).toEqual([]);
});

test("the letter stays exactly where it is while it gives way on a wide screen", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await holdGlides(page);
  const lines = page.locator(`${letter} p`);
  const places = () => lines.evaluateAll((all) => all.map((line) => Math.round(line.getBoundingClientRect().y)));
  const before = await places();
  await tab(page, "Bookshelf").click();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room-transition", "glide");
  expect(await places()).toEqual(before);
});
