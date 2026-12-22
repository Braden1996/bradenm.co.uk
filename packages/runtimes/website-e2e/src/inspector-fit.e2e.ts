import { expect, test } from "@playwright/test";

import metadata from "@bradenm/bookshelf/data/bookshelf-metadata.json" with { type: "json" };

import { bookButton } from "./testing/catalogue";

const longest = metadata.toSorted((a, b) => (b.description ?? "").length - (a.description ?? "").length)[0];

// The whole note is on screen at once: a long description never makes it scroll.
for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1350, height: 640 },
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
  { width: 844, height: 390 },
]) {
  test(`the longest book note fits a ${viewport.width}×${viewport.height} window`, async ({ page }) => {
    if (!longest) throw new Error("The catalogue needs a described book");
    await page.setViewportSize(viewport);
    await page.goto("/bookshelf");
    await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
    await page.getByRole("searchbox", { name: "Search the shelf" }).fill(longest.title);
    await bookButton(page, longest.title).click();
    const dialog = page.locator("[data-book-inspector]");
    await expect(dialog.locator("[data-inspect-description]")).not.toBeEmpty();
    await page.waitForTimeout(700);
    await page.screenshot({
      path: `artifacts/atlas/inspector-fit-${viewport.width}x${viewport.height}.png`,
    });
    const size = await dialog.evaluate((element) => {
      const note = element.querySelector("[data-inspect-details]")?.getBoundingClientRect();
      return {
        overflow: element.scrollHeight - element.clientHeight,
        noteTop: note?.top ?? -1,
        noteBottom: note?.bottom ?? Number.POSITIVE_INFINITY,
        height: innerHeight,
      };
    });
    expect(size.overflow).toBeLessThanOrEqual(0);
    expect(size.noteTop).toBeGreaterThanOrEqual(0);
    expect(size.noteBottom).toBeLessThanOrEqual(size.height);
  });
}
