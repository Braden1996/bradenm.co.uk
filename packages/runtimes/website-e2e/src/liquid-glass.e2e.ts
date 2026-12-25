import { devices, expect, test, type Page } from "@playwright/test";

test.use({ ...devices["iPhone 15 Pro Max"], defaultBrowserType: "chromium" });

const lens = ".site-menu > .liquid-glass__lens";

async function wake(page: Page) {
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  await page.evaluate(() => window.scrollTo({ top: 420, behavior: "instant" }));
  await expect(page.locator(lens)).toBeVisible();
}

/** Average colour of the lens along a line just inside the lower edge of the header. */
function edgeInk(page: Page) {
  return page.locator(lens).evaluate((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("The lens is a canvas");
    const context = canvas.getContext("2d");
    const scale = canvas.width / canvas.offsetWidth;
    const row = context?.getImageData(0, Math.round((canvas.offsetHeight - 4) * scale), canvas.width, 1).data;
    return row ? Array.from(row) : [];
  });
}

test("the lens waits for a reader, then bends the covers under the glass as they scroll", async ({ page }) => {
  await page.goto("/bookshelf");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
  await expect(page.locator(lens)).toHaveCount(0);
  await wake(page);
  await expect.poll(async () => (await edgeInk(page)).some((value) => value > 0)).toBe(true);
  // The covers are decoded away from the page, so wait for the lens to have settled on them.
  let before = await edgeInk(page);
  await expect
    .poll(async () => {
      const now = await edgeInk(page);
      const same = now.join() === before.join();
      before = now;
      return same;
    })
    .toBe(true);
  await page.evaluate(() => window.scrollBy({ top: 200, behavior: "instant" }));
  await expect.poll(async () => (await edgeInk(page)).join() === before.join()).toBe(false);
});

test("no fixed layer crosses the edge Safari's toolbar takes its colour from", async ({ page }) => {
  await wake(page);
  const crossing = await page.evaluate(() =>
    [...document.querySelectorAll("*")].flatMap((element) => {
      const { position } = getComputedStyle(element);
      const { left, right, bottom, top, height } = element.getBoundingClientRect();
      const crosses = left < innerWidth / 2 && right > innerWidth / 2 && bottom > innerHeight - 8 && top < innerHeight;
      return /fixed|sticky/.test(position) && height > 0 && crosses ? [element.outerHTML.slice(0, 120)] : [];
    }),
  );
  expect(crossing).toEqual([]);
});

test("Connect pours out of its tab, holds every place and goes back", async ({ page }) => {
  await wake(page);
  const connect = page.getByRole("button", { name: "Connect", exact: true });
  await connect.tap();
  const unfold = page.locator(".site-menu__unfold");
  const menu = page.locator(".site-menu");
  await expect.poll(() => menu.evaluate((element) => getComputedStyle(element).getPropertyValue("--pour"))).toBe("1");
  // One piece of glass: the bar's own body reaches down round the last place.
  const glassFoot = await menu.evaluate(
    (element) =>
      element.getBoundingClientRect().bottom +
      Number.parseFloat(getComputedStyle(element).getPropertyValue("--drop-depth")),
  );
  const width = page.viewportSize()?.width ?? 0;
  for (const place of await unfold.getByRole("link").all()) {
    // Whole, but for the last digit of the rounding.
    await expect(place).toBeInViewport({ ratio: 0.999 });
    const bounds = await place.boundingBox();
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThan(width);
    expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThan(glassFoot);
  }
  await connect.tap();
  await expect(unfold).toBeHidden();
});

test("the bars are fixed on their own, so nothing the page does can carry them", async ({ page }) => {
  await wake(page);
  const bars = () =>
    page.evaluate(() =>
      [".site-menu", "[data-room-toolbar]"].map((selector) => {
        const bar = document.querySelector<HTMLElement>(selector);
        const held: string[] = [];
        for (let above = bar?.parentElement; above; above = above.parentElement) {
          if (/fixed|sticky/.test(getComputedStyle(above).position)) held.push(above.className);
        }
        return { held, position: bar && getComputedStyle(bar).position, top: bar?.getBoundingClientRect().top };
      }),
    );
  const before = await bars();
  for (const { held, position } of before) expect({ held, position }).toEqual({ held: [], position: "fixed" });
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  expect(await bars()).toEqual(before);
});

test("the two bars share one width, down to a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await wake(page);
  const menu = await page.locator(".site-menu").boundingBox();
  const search = await page.locator("[data-overlay-search]").boundingBox();
  expect(search?.x).toBeCloseTo(menu?.x ?? -1, 0);
  expect(search?.width).toBeCloseTo(menu?.width ?? -1, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("where the lens cannot be drawn the painted glass stands on its own", async ({ page }) => {
  await page.addInitScript(() => {
    // A driver that refuses the shaders; the page must not mind.
    Object.defineProperty(WebGL2RenderingContext.prototype, "getProgramParameter", { value: () => false });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/bookshelf");
  await page.evaluate(() => window.scrollTo({ top: 420, behavior: "instant" }));
  await page.getByRole("button", { name: "Connect", exact: true }).tap();
  await expect(page.getByRole("link", { name: "GitHub (opens in a new tab)" })).toBeVisible();
  await expect(page.locator(lens)).toHaveCount(0);
  expect(errors).toEqual([]);
});
