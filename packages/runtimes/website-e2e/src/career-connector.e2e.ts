import { expect, test, type Locator, type Page } from "@playwright/test";

/** The laid dabs, in order from the word to the note, against everything they must keep clear of. */
function trailGeometry(trigger: Locator) {
  return trigger.evaluate((element) => {
    const passage = document.querySelector("[data-about-passage]");
    const label = element.querySelector(".inline-entity__label");
    const heading = document.querySelector("[data-popover-layer=active] .career-card__org");
    const tenure = document.querySelector("[data-popover-layer=active] .career-card__tenure");
    const marks = [...document.querySelectorAll("[data-career-connector] > *")];
    if (!passage || !label || !heading || !tenure || marks.length < 3) {
      throw new Error("The selected note needs its label, heading and a trail of dabs");
    }
    // The callback runs in the browser, so it cannot reference a helper outside it.
    const bounds = (rect: DOMRect) => ({
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
    });
    const textRects = [];
    const walker = document.createTreeWalker(passage, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent?.trim() || element.contains(walker.currentNode)) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) textRects.push(bounds(rect));
      }
    }
    const points = marks.map((mark) => {
      const rect = mark.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    return {
      label: bounds(label.getBoundingClientRect()),
      letterSize: Number.parseFloat(getComputedStyle(label).fontSize),
      heading: bounds(heading.getBoundingClientRect()),
      tenure: bounds(tenure.getBoundingClientRect()),
      rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      textRects,
      // The last two marks are the arrowhead.
      trail: points.slice(0, -2),
      arrowhead: points.slice(-2),
    };
  });
}

async function openNote(page: Page, slug: string, placement: string) {
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const trigger = page.locator(`[data-career-entity][href="#career-card-${slug}"]`);
  await trigger.click();
  const note = page.locator("[data-career-popover]");
  await expect(note).toHaveAttribute("data-state", "open");
  await expect(note).toHaveAttribute("data-placement", placement);
  return trigger;
}

for (const viewport of [
  { width: 1350, height: 940 },
  { width: 1440, height: 1000 },
  { width: 1100, height: 800 },
]) {
  for (const { slug, placement, exposed } of [
    { slug: "cleo", placement: "left", exposed: false },
    { slug: "cardiff-university", placement: "right", exposed: false },
    { slug: "theodo-uk", placement: "right", exposed: true },
    { slug: "thought-machine", placement: "left", exposed: true },
  ]) {
    test(`${placement} dabs lead from ${slug} to its note at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const trigger = await openNote(page, slug, placement);
      const { arrowhead, heading, label, letterSize, rem, tenure, textRects, trail } = await trailGeometry(trigger);
      const direction = placement === "right" ? 1 : -1;
      const first = trail[0];
      const last = trail.at(-1);
      if (!first || !last) throw new Error("The trail needs two ends");

      const edge = placement === "right" ? label.right : label.left;
      expect((first.x - edge) * direction).toBeGreaterThan(3);
      expect((first.x - edge) * direction).toBeLessThan(12);
      const underlineY = label.bottom - letterSize * 0.17;
      if (exposed) expect(Math.abs(first.y - underlineY)).toBeLessThan(1);
      else expect(first.y).toBeGreaterThan(underlineY + 2);

      // The arrowhead ends the trail level with the heading's stroke, a few pixels short of it.
      const headingEnd =
        placement === "right" ? heading.left : heading.left + Math.min(heading.right - heading.left, 7 * rem);
      for (const wing of arrowhead) {
        expect((headingEnd - wing.x) * direction).toBeGreaterThan(4);
        expect((headingEnd - wing.x) * direction).toBeLessThan(14);
        expect(Math.abs(wing.y - (heading.bottom - 0.2 * rem))).toBeLessThan(4);
      }

      const collisions = [...trail, ...arrowhead].filter((point) =>
        [...textRects, tenure].some(
          (rect) =>
            point.x > rect.left - 1 && point.x < rect.right + 1 && point.y > rect.top - 1 && point.y < rect.bottom + 1,
        ),
      );
      expect(collisions).toEqual([]);

      await page.keyboard.press("Escape");
      await expect(page.locator("[data-career-popover]")).not.toHaveAttribute("data-state", "open");
    });
  }
}

test("the dabs land one after another, from the word to the note", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openNote(page, "cleo", "left");
  const delays = await page.locator("[data-career-connector] > *").evaluateAll((marks) =>
    marks.map((mark) => {
      const [animation] = mark.getAnimations();
      return animation ? Number(animation.effect?.getTiming().delay) : undefined;
    }),
  );
  const pending = delays.filter((delay) => delay !== undefined);
  expect(pending).toEqual(pending.toSorted((a, b) => a - b));
  // Every dab settles at full strength, including on the first visit, which has to fetch the paint.
  await expect
    .poll(() =>
      page
        .locator("[data-career-connector] > *")
        .evaluateAll((marks) => marks.every((mark) => getComputedStyle(mark).opacity === "1")),
    )
    .toBe(true);
});
