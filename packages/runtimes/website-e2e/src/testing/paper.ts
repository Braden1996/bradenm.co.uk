import type { Page } from "@playwright/test";

/** Scroll relative to the end of the page and let it paint. */
export async function scrollFromEnd(page: Page, distance: number): Promise<void> {
  await page.evaluate(async (offset) => {
    const owner = matchMedia("(max-width: 760px)").matches
      ? document.scrollingElement
      : document.querySelector(".page-wrap");
    if (!owner) throw new Error("Scrolling needs the page's scroll owner");
    owner.scrollTo({ top: owner.scrollHeight - owner.clientHeight + offset, behavior: "instant" });
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
    });
  }, distance);
}

/** Drag the sheet this far past the end of the page with one finger, and keep holding it there. */
export async function holdPull(page: Page, distance: number): Promise<void> {
  await releasePull(page);
  await scrollFromEnd(page, 0);
  await page.evaluate(async (pull) => {
    const sheet = document.querySelector<HTMLElement>(".panel-shell");
    if (!sheet) throw new Error("Holding a pull needs the sheet");
    // One helper builds both ends of the drag inside the browser.
    const dispatch = (type: string, clientY: number) => {
      const touch = new Touch({ identifier: 1, target: sheet, clientX: 300, clientY });
      sheet.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: [touch], changedTouches: [touch] }));
    };
    dispatch("touchstart", 600);
    dispatch("touchmove", 600 - pull);

    // The sheet eases after the finger, so wait until it has stopped for a few frames.
    const settle = async (previous: number, still: number): Promise<void> => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
      const { top } = sheet.getBoundingClientRect();
      const frames = top === previous ? still + 1 : 0;
      if (frames < 4) await settle(top, frames);
    };
    await settle(Number.NaN, 0);
  }, distance);
}

/** Lift the finger and wait for the sheet to come back to rest. */
export async function releasePull(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelector(".panel-shell")?.dispatchEvent(new TouchEvent("touchend", { bubbles: true }));
  });
  await page.waitForFunction(() => {
    const sheet = document.querySelector<HTMLElement>(".panel-shell");
    return sheet && getComputedStyle(sheet).transform === "none";
  });
}
