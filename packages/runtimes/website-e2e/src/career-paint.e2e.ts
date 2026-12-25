import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const paint = /letter-card-|popover-divider|newsreader-italic/;

test("a note opens on a phone with its paint and italic already there", async ({ page }) => {
  const requested: string[] = [];
  page.on("requestfinished", (request) => {
    if (paint.test(request.url())) requested.push(request.url());
  });
  await page.goto("/");
  // Nine strokes, the divider and the italic, fetched once the page is quiet.
  await expect.poll(() => requested.length).toBe(11);
  await page.locator('[data-career-entity][href="#career-card-attio"]').tap();
  const modal = page.locator("[data-career-modal]");
  await expect(modal).toBeVisible();
  expect(await page.evaluate(() => document.fonts.check('italic 1rem "Newsreader"'))).toBe(true);
  await page.waitForTimeout(500);
  expect(requested).toHaveLength(11);
});

test("the glass lens waits for a note opened by the first touch", async ({ page }) => {
  await page.goto("/");
  const lens = page.waitForEvent("requestfinished", (request) => /liquid-glass.*\.js/.test(request.url()));
  const name = page.locator('[data-career-entity][href="#career-card-attio"]');
  await expect(name).toHaveAttribute("aria-expanded", "false");
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    document.addEventListener("pointerdown", () => void performance.mark("touch"), { capture: true, once: true });
  });
  await name.tap();
  await expect(page.locator("[data-career-modal]")).toBeVisible();
  await lens;
  const wait = await page.evaluate(() => {
    const touch = performance.getEntriesByName("touch")[0]?.startTime ?? 0;
    const script = performance.getEntriesByType("resource").find((entry) => /liquid-glass.*\.js/.test(entry.name));
    return (script?.startTime ?? 0) - touch;
  });
  expect(wait).toBeGreaterThan(600);
});
