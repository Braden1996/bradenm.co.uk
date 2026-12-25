import { expect, test } from "@playwright/test";

import { parseAtlasPayload } from "@bradenm/bookshelf/atlas-payload";

import { warmAtlas } from "./testing/atlas";
import { BOOK_COUNT, bookButton } from "./testing/catalogue";

for (const profile of [
  { name: "desktop", width: 1350, height: 940, reduced: false },
  { name: "printed", width: 1350, height: 940, reduced: true },
  { name: "mobile", width: 390, height: 844, reduced: false },
]) {
  test(`${profile.name} category buttons return to a dimmed shelf with search and a filter reset`, async ({ page }) => {
    await page.setViewportSize({ width: profile.width, height: profile.height });
    if (profile.reduced) await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/bookshelf");
    const atlas = page.locator("[data-atlas]");
    const books = page.locator("[data-book-card]");
    await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
    const original = await books.first().boundingBox();
    await bookButton(page, "12 Rules for Life").click();
    const dialog = page.locator("[data-book-inspector]");
    await expect(dialog.locator("[data-inspect-audio]")).toBeVisible();
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Show books in Psychology", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(atlas).toHaveAttribute("data-atlas-category", "Psychology");
    const clear = page.getByRole("button", { name: "Clear Psychology filter" });
    await expect(clear).toBeVisible();
    await expect(clear).toBeFocused();
    await expect(books).toHaveCount(BOOK_COUNT);
    const muted = books.locator("[data-category-muted]");
    // Count from the server's compact index, independently of the filter DOM.
    const payload = parseAtlasPayload((await page.locator("[data-bookshelf-payload]").textContent()) ?? "");
    if (!payload) throw new Error("The page carries no readable catalogue");
    const expected = payload.books.filter((book) => book.details?.categories?.includes("Psychology")).length;
    await expect(page.locator("[data-book-card]:not([data-category-muted])")).toHaveCount(expected);
    await expect(page.locator("[data-book-card][data-category-muted]")).toHaveCount(BOOK_COUNT - expected);
    await expect(page.locator("[data-results-count]")).toHaveText(`${expected} of ${BOOK_COUNT} titles in Psychology`);
    if (profile.width > 760) {
      const after = await books.first().boundingBox();
      expect(after).toEqual(original);
      const label = await clear.boundingBox();
      const search = await page.locator("[data-search-input]").boundingBox();
      expect(label && search && label.x + label.width < search.x).toBe(true);
      await expect(page.locator("[data-category-muted] .atlas-book__preview").first()).toHaveCSS("opacity", "0.25");
      if (!profile.reduced) {
        await expect(page.locator("[data-atlas-canvas]")).toHaveCSS("opacity", "1");
        await expect(page.locator("[data-category-muted][data-live-cover]")).toHaveCount(0);
        await page.mouse.move(650, 430);
        await page.mouse.wheel(0, -120);
        await expect.poll(async () => Number(await atlas.getAttribute("data-atlas-zoom"))).toBeGreaterThan(1);
        await expect(page.locator("[data-category-muted][data-live-cover]")).toHaveCount(0);
      }
    }
    await page.screenshot({ path: `artifacts/atlas/category-${profile.name}.png` });
    await page.locator("[data-search-input]").fill("peterson");
    await expect(page.locator("[data-book-card]:not([hidden])")).toHaveCount(3);
    await expect(atlas).toHaveAttribute("data-atlas-category", "Psychology");
    await page.getByRole("button", { name: "12 Rules for Life — Jordan B. Peterson", exact: true }).click();
    await expect(dialog.locator("[data-inspect-cover]")).toHaveAttribute("alt", "12 Rules for Life");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(atlas).not.toHaveAttribute("data-atlas-category");
    await expect(muted).toHaveCount(0);
    await expect(page.locator("[data-category-muted]")).toHaveCount(0);
    await expect(page.locator("[data-search-input]")).toHaveValue("peterson");
    await page.locator("[data-search-input]").fill("");
    await expect(page.locator("[data-book-card]:not([hidden])")).toHaveCount(BOOK_COUNT);
  });
}

test("tooltip metadata sits alongside the author without fetching the inspection catalogue", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/bookshelf/details.json")) requests.push(request.url());
  });
  await page.goto("/bookshelf");
  await warmAtlas(page);
  await expect(page.locator("[data-atlas]")).toHaveAttribute("data-atlas-ready", "true");
  await bookButton(page, "12 Rules for Life").hover();
  const note = page.getByRole("tooltip");
  await expect(note).toContainText("Jordan B. Peterson");
  await expect(note.locator("[data-tooltip-date]")).toHaveText("2018");
  await expect(note.locator("[data-tooltip-pages]")).toHaveText("448 pages");
  await expect(note).not.toContainText(/Physical|Audiobook/);
  await page.evaluate(() => document.fonts.ready);
  const author = await note.locator("[data-tooltip-author]").boundingBox();
  const year = await note.locator("[data-tooltip-date]").boundingBox();
  expect(author && year && year.x > author.x + author.width).toBe(true);
  expect(requests).toEqual([]);
  await page.screenshot({ path: "artifacts/atlas/tooltip-metadata.png" });
});

for (const width of [1100, 1350, 1600]) {
  for (const direction of ["to Bookshelf", "to About"] as const) {
    test(`the ${width}px shelf keeps its geometry throughout navigation ${direction}`, async ({ page }) => {
      const target = direction === "to Bookshelf" ? "/bookshelf" : "/";
      await page.setViewportSize({ width, height: 940 });
      await page.goto(direction === "to Bookshelf" ? "/" : "/bookshelf");
      await page.locator(`[data-site-menu-path="${target}"]`).hover();
      const { frames, phases } = await page.evaluate(async (path) => {
        const samples: {
          x: number;
          y: number;
          width: number;
          height: number;
          visibleLeft: number;
          visibleRight: number;
          visibleBottom: number;
          bookY: number;
          bookHeight: number;
          phase: string;
        }[] = [];
        const sample = () => {
          const stage = document.querySelector<HTMLElement>("[data-about-rooms]");
          const shelf = document.querySelector<HTMLElement>('[data-about-room="bookshelf"]');
          const atlasElement = document.querySelector<HTMLElement>("[data-atlas-stage]");
          const atlas = atlasElement?.getBoundingClientRect();
          const book = document.querySelector("[data-book-open]")?.getBoundingClientRect();
          if (
            !atlasElement ||
            !atlas?.height ||
            !book?.height ||
            !shelf ||
            !(
              // Mid-change the shelf counts from when it can be seen, whichever room has the sheet.
              (stage?.dataset["scrub"]
                ? Number(getComputedStyle(shelf).opacity) > 0.1
                : stage?.dataset["room"] === "bookshelf")
            )
          ) {
            return;
          }
          // A stable bounding box can still jump visibly when an ancestor stops
          // clipping the atlas's bleed. Intersect each clipping ancestor's padding
          // box with the viewport to track the actual exposed paper edges.
          let visibleLeft = Math.max(0, atlas.left);
          let visibleRight = Math.min(innerWidth, atlas.right);
          let visibleBottom = Math.min(innerHeight, atlas.bottom);
          for (let ancestor = atlasElement.parentElement; ancestor; ancestor = ancestor.parentElement) {
            const style = getComputedStyle(ancestor);
            const box = ancestor.getBoundingClientRect();
            if (style.overflowX !== "visible") {
              visibleLeft = Math.max(visibleLeft, box.left + ancestor.clientLeft);
              visibleRight = Math.min(visibleRight, box.left + ancestor.clientLeft + ancestor.clientWidth);
            }
            if (style.overflowY !== "visible") {
              visibleBottom = Math.min(visibleBottom, box.top + ancestor.clientTop + ancestor.clientHeight);
            }
          }
          samples.push({
            x: atlas.x,
            y: atlas.y,
            width: atlas.width,
            height: atlas.height,
            visibleLeft,
            visibleRight,
            visibleBottom,
            bookY: book.y,
            bookHeight: book.height,
            phase: stage?.dataset["scrub"] ?? "settled",
          });
        };
        // The fade is shorter than a slow machine's longest frame, so it can pass without one being
        // drawn. Its phases are read as they are set; every frame that is drawn is still measured.
        const seen: string[] = [];
        const rooms = document.querySelector<HTMLElement>("[data-about-rooms]");
        if (!rooms) throw new Error("Missing rooms");
        const observer = new MutationObserver(() => {
          seen.push(rooms.dataset["scrub"] ?? "settled");
        });
        observer.observe(rooms, { attributeFilter: ["data-scrub"] });
        sample();
        document.querySelector<HTMLAnchorElement>(`[data-site-menu-path="${path}"]`)?.click();
        const start = performance.now();
        await new Promise<void>((resolve) => {
          const frame = () => {
            sample();
            if (performance.now() - start < 2400) requestAnimationFrame(frame);
            else resolve();
          };
          requestAnimationFrame(frame);
        });
        observer.disconnect();
        return { frames: samples, phases: seen };
      }, target);
      expect(phases).toContain(target === "/bookshelf" ? "out" : "in");
      expect(phases.at(-1)).toBe("settled");
      expect(frames.some((sample) => sample.phase === "settled")).toBe(true);
      for (const key of [
        "x",
        "y",
        "width",
        "height",
        "visibleLeft",
        "visibleRight",
        "visibleBottom",
        "bookY",
        "bookHeight",
      ] as const) {
        const values = frames.map((sample) => sample[key]);
        expect(Math.max(...values) - Math.min(...values), key).toBeLessThanOrEqual(1);
      }
      await expect(page.locator("[data-about-rooms]")).toHaveAttribute(
        "data-room",
        target === "/bookshelf" ? "bookshelf" : "letter",
      );
    });
  }
}
