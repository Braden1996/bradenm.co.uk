import { expect, test, type Page } from "@playwright/test";

const crossing = "canvas[data-crossing]";
const inPlace = ".about-portrait__media-clip > [data-about-portrait-canvas]";

async function wakePortrait(page: Page) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.locator(".about-portrait").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-about-portrait]")).toHaveAttribute("data-motion-ready", "true");
}

/** Notes every canvas that starts any graphics of its own, and whether the dots were ever over the page. */
async function watchCanvases(page: Page) {
  await page.addInitScript(() => {
    const seen = new Set<string>();
    const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
    if (!original) throw new Error("The browser has no getContext to watch");
    Object.defineProperty(HTMLCanvasElement.prototype, "originalGetContext", original);
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value(
        this: HTMLCanvasElement & { originalGetContext: HTMLCanvasElement["getContext"] },
        contextId: string,
        options?: CanvasRenderingContext2DSettings | WebGLContextAttributes,
      ) {
        if (contextId === "webgl2") seen.add(this.className);
        document.documentElement.dataset["testGraphics"] = [...seen].join(" ");
        return this.originalGetContext(contextId, options);
      },
    });
    document.addEventListener("DOMContentLoaded", () => {
      new MutationObserver(() => {
        if (document.querySelector("canvas[data-crossing]")) document.documentElement.dataset["testCrossed"] = "true";
      }).observe(document.body, { attributes: true, childList: true, subtree: true });
    });
  });
}

test("the dots cross to the books and back, over rooms that have already changed", async ({ page }) => {
  await watchCanvases(page);
  await wakePortrait(page);
  const html = page.locator("html");
  const shelf = page.locator("[data-atlas-stage]");
  await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
  await expect(page).toHaveURL(/\/bookshelf$/);
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
  await expect(html).toHaveAttribute("data-test-crossed", "true");
  await expect(page.locator(crossing)).toHaveCount(0);
  await expect(page.locator(inPlace)).toHaveCount(1);
  await expect(shelf).toHaveCSS("opacity", "1");
  // The shelf stays a page of pictures until somebody touches it.
  await expect(html).toHaveAttribute("data-test-graphics", "about-portrait__canvas");

  await html.evaluate((element) => {
    delete element.dataset["testCrossed"];
  });
  await page.getByRole("link", { name: "About", exact: true }).click();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "letter");
  await expect(html).toHaveAttribute("data-test-crossed", "true");
  await expect(page.locator(crossing)).toHaveCount(0);
  await expect(page.locator(inPlace)).toBeVisible();
  await expect(page.locator("[data-about-portrait]")).toHaveAttribute("data-motion-ready", "true");
});

test("a press during the crossing gives the shelf straight to the reader", async ({ page }) => {
  await wakePortrait(page);
  await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
  await page.locator(crossing).waitFor({ state: "attached" });
  await page.evaluate(() => {
    window.dispatchEvent(new PointerEvent("pointerdown"));
  });
  expect(await page.locator(crossing).count()).toBe(0);
  await expect(page.locator("[data-atlas-stage]")).toHaveCSS("opacity", "1");
});

test("books that never arrive leave the shelf in view", async ({ page }) => {
  await page.route("**/atlas/previews.*.webp", () => new Promise<void>(() => {}));
  await wakePortrait(page);
  await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
  await expect(page.locator(crossing)).toHaveCount(0);
  await expect(page.locator("[data-atlas-stage]")).toHaveCSS("opacity", "1");
});

test("a reader who asked for less motion changes rooms without the dots", async ({ page }) => {
  await watchCanvases(page);
  await wakePortrait(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".about-portrait__poster")).toHaveCSS("opacity", "1");
  await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
  await expect(page.locator("html")).not.toHaveAttribute("data-test-crossed");
});

test("the letter's words wait for the dots, and come up where they stay", async ({ page }) => {
  await wakePortrait(page);
  await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
  await expect(page.locator(crossing)).toHaveCount(0);
  const frames = await page.evaluate(async () => {
    const seen: { opacity: number; place: string }[] = [];
    document.querySelector<HTMLAnchorElement>('[data-site-menu-path="/"]')?.click();
    const until = performance.now() + 20_000;
    while (performance.now() < until) {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
      const print = document.querySelector<HTMLElement>("[data-about-portrait]");
      const line = print?.querySelector("p")?.getBoundingClientRect();
      const under = document.querySelector("canvas[data-crossing]") !== null;
      if (!under && seen.length > 0) break;
      if (print && line && line.height > 0) {
        const opacity = Number(getComputedStyle(print).opacity);
        seen.push({ opacity, place: `${line.x.toFixed(1)} ${line.y.toFixed(1)}` });
      }
    }
    return seen;
  });
  expect(frames.at(0)?.opacity).toBe(0);
  expect(frames.at(-1)?.opacity).toBe(1);
  expect(new Set(frames.map(({ place }) => place)).size).toBe(1);
  const shades = frames.map(({ opacity }) => opacity);
  expect(shades).toEqual(shades.toSorted((one, other) => one - other));
});

test("the stroke at the foot leaves with the dots, and is back on the page after them", async ({ page }) => {
  await wakePortrait(page);
  const stroke = page.locator(".about-portrait__foot-clip");
  await page.evaluate(() => {
    const clip = document.querySelector(".about-portrait__foot-clip");
    if (!clip) throw new Error("Missing stroke");
    new MutationObserver(() => {
      const hidden = getComputedStyle(clip).visibility === "hidden";
      if (hidden) document.documentElement.dataset["testStroke"] = "drawn by the dots";
    }).observe(clip, { attributeFilter: ["style"] });
  });
  await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-test-stroke", "drawn by the dots");
  await expect(page.locator(crossing)).toHaveCount(0);
  await page.getByRole("link", { name: "About", exact: true }).click();
  await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "letter");
  await expect(page.locator(crossing)).toHaveCount(0);
  await expect(stroke).toBeVisible();
});
