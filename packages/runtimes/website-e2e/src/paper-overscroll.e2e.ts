import { expect, test, type Page } from "@playwright/test";

import { paperOverscrollColumnHeight } from "@bradenm/browser-kit/paper-overscroll-shape";

import { holdPull, scrollFromEnd } from "./testing/paper";

function geometry(page: Page) {
  return page.evaluate(() => {
    const pageWrap = document.querySelector<HTMLElement>(".page-wrap");
    const sheet = pageWrap?.querySelector<HTMLElement>(".panel-shell");
    const foot = pageWrap?.querySelector<HTMLElement>("[data-paper-foot-wash]");
    if (!pageWrap || !sheet || !foot) {
      throw new Error("Paper geometry needs the page, sheet, and footer wash");
    }
    const mobile = matchMedia("(max-width: 760px)").matches;
    const owner = mobile ? document.scrollingElement : pageWrap;
    if (!owner) throw new Error("Paper geometry needs a native scroll owner");
    return {
      bottom: owner.scrollHeight - owner.clientHeight,
      scrollTop: owner.scrollTop,
      scrollHeight: owner.scrollHeight,
      sheetHeight: sheet.getBoundingClientRect().height,
      sheetBottom: sheet.getBoundingClientRect().bottom,
      footBottom: foot.getBoundingClientRect().bottom,
      footLeft: foot.getBoundingClientRect().left,
      footRight: foot.getBoundingClientRect().right,
      viewportWidth: innerWidth,
      viewportBottom: mobile ? innerHeight : pageWrap.getBoundingClientRect().bottom,
    };
  });
}

function washColumns(page: Page) {
  return page.locator("[data-paper-overscroll]").evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Wash sampling needs its drawing context");
    const scale = canvas.clientHeight / canvas.height;
    return [0, Math.floor(canvas.width / 2), canvas.width - 1].map((x) => {
      const pixels = context.getImageData(x, 0, 1, canvas.height).data;
      let top = canvas.height;
      for (let y = 0; y < canvas.height; y += 1) {
        if ((pixels[y * 4 + 3] ?? 0) >= 8) {
          top = y;
          break;
        }
      }
      return {
        height: (canvas.height - top) * scale,
        bottomAlpha: pixels.at(-1) ?? 0,
      };
    });
  });
}

async function stretchedColourDifference(page: Page, rest: number) {
  const wash = page.locator("[data-paper-overscroll]");
  const { width, height, cssHeight } = await wash.evaluate((canvas: HTMLCanvasElement) => ({
    width: canvas.width,
    height: canvas.height,
    cssHeight: canvas.clientHeight,
  }));
  const columnHeights = Array.from(
    { length: width },
    (_, x) => paperOverscrollColumnHeight(x / (width - 1), 1, cssHeight, rest) * (height / cssHeight),
  );

  return wash.evaluate(async (canvas: HTMLCanvasElement, heights) => {
    const source = new Image();
    source.src = canvas.dataset["overscrollSrc"] ?? "";
    await source.decode();
    const reference = document.createElement("canvas");
    reference.width = canvas.width;
    reference.height = canvas.height;
    const context = reference.getContext("2d");
    const rendered = canvas.getContext("2d");
    if (!context || !rendered) throw new Error("Pigment comparison needs drawing contexts");

    // Stretch the unchanged resting wash into the same geometry. Pull strength
    // may add coverage, but the underlying orange, blue, and green must agree.
    for (const [x, columnHeight] of heights.entries()) {
      context.drawImage(source, x, 0, 1, source.naturalHeight, x, canvas.height - columnHeight, 1, columnHeight);
    }
    const expected = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const actual = rendered.getImageData(0, 0, canvas.width, canvas.height).data;
    let difference = 0;
    let compared = 0;
    for (let offset = 0; offset < expected.length; offset += 4) {
      // Sample the visible body and compare both pigments at the pulled wash's
      // coverage, so alpha strengthening itself does not count as a hue change.
      if ((expected[offset + 3] ?? 0) < 64) continue;
      const coverage = (actual[offset + 3] ?? 0) / 255;
      for (let channel = 0; channel < 3; channel += 1) {
        difference = Math.max(
          difference,
          Math.abs(
            Math.round((actual[offset + channel] ?? 0) * coverage) -
              Math.round((expected[offset + channel] ?? 0) * coverage),
          ),
        );
      }
      compared += 1;
    }
    return { compared, difference };
  }, columnHeights);
}

for (const { name, viewport, travel, lift, rest, paths } of [
  {
    name: "desktop",
    viewport: { width: 1350, height: 940 },
    travel: 480,
    lift: 133,
    rest: 45,
    paths: ["/", "/bookshelf"],
  },
  {
    name: "tablet",
    viewport: { width: 820, height: 1100 },
    travel: 480,
    lift: 133,
    rest: 45,
    paths: ["/", "/bookshelf"],
  },
  { name: "phone", viewport: { width: 390, height: 700 }, travel: 480, lift: 133, rest: 72, paths: ["/"] },
]) {
  test(`${name} wash grows upward and strengthens its colours across its full width`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    await holdPull(page, 1);
    await expect(page.locator("[data-paper-overscroll]")).toHaveCSS("opacity", "1");
    await holdPull(page, 0);

    const restingDifference = await page
      .locator("[data-paper-overscroll]")
      .evaluate(async (canvas: HTMLCanvasElement, restingHeight) => {
        const source = new Image();
        source.src = canvas.dataset["overscrollSrc"] ?? "";
        await source.decode();
        const reference = document.createElement("canvas");
        reference.width = canvas.width;
        reference.height = canvas.height;
        const context = reference.getContext("2d");
        const rendered = canvas.getContext("2d");
        if (!context || !rendered) throw new Error("Wash comparison needs drawing contexts");
        const height = (restingHeight * canvas.height) / canvas.clientHeight;
        context.drawImage(source, 0, canvas.height - height, canvas.width, height);
        const expected = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const actual = rendered.getImageData(0, 0, canvas.width, canvas.height).data;
        let alphaDifference = 0;
        let colourDifference = 0;
        for (let offset = 0; offset < expected.length; offset += 4) {
          const actualAlpha = actual[offset + 3] ?? 0;
          const expectedAlpha = expected[offset + 3] ?? 0;
          alphaDifference = Math.max(alphaDifference, Math.abs(actualAlpha - expectedAlpha));
          for (let channel = 0; channel < 3; channel += 1) {
            const actualColour = ((actual[offset + channel] ?? 0) * actualAlpha) / 255;
            const expectedColour = ((expected[offset + channel] ?? 0) * expectedAlpha) / 255;
            // Compare the visible eight-bit colour over black and white,
            // exposing pigment and coverage without amplifying near-zero alpha.
            colourDifference = Math.max(
              colourDifference,
              Math.abs(Math.round(actualColour) - Math.round(expectedColour)),
              Math.abs(Math.round(actualColour + 255 - actualAlpha) - Math.round(expectedColour + 255 - expectedAlpha)),
            );
          }
        }
        return { alphaDifference, colourDifference };
      }, rest);
    // A whole-image resize and individual column resampling can round coverage
    // by two levels and composited colour by three, even for the same source.
    expect(restingDifference.alphaDifference).toBeLessThanOrEqual(2);
    expect(restingDifference.colourDifference).toBeLessThanOrEqual(3);

    const resting = await washColumns(page);
    let previous = resting;
    for (const column of previous) {
      expect(column.height).toBeGreaterThan(0);
      expect(column.height).toBeLessThanOrEqual(rest);
      expect(column.bottomAlpha).toBeGreaterThan(0);
    }
    for (const distance of [1, 4, 10, 24, 48, travel]) {
      await holdPull(page, distance);
      const current = await washColumns(page);
      for (const [index, column] of current.entries()) {
        expect(column.height).toBeGreaterThanOrEqual((previous[index]?.height ?? 0) - 1);
        expect(column.bottomAlpha).toBeGreaterThan(0);
        expect(column.bottomAlpha).toBeGreaterThanOrEqual((previous[index]?.bottomAlpha ?? 0) - 1);
      }
      previous = current;
    }
    for (const [index, column] of previous.entries()) {
      expect(column.height).toBeGreaterThan(rest);
      expect(column.bottomAlpha).toBeGreaterThan((resting[index]?.bottomAlpha ?? 0) + 30);
    }
    const pigments = await stretchedColourDifference(page, rest);
    expect(pigments.compared).toBeGreaterThan(1000);
    // Allow only three visible eight-bit levels from Canvas2D resampling.
    expect(pigments.difference).toBeLessThanOrEqual(3);
  });

  for (const path of paths) {
    test(`${name} ${path} wash stays visible through page scrolling, a pull, and spring return`, async ({ page }) => {
      await page.setViewportSize({
        ...viewport,
        height: 640,
      });
      await page.goto(path, { waitUntil: "domcontentloaded" });
      // A phone's wash is part of the page: it starts below the window and rises as the end does.
      const expectedFoot = (frame: Awaited<ReturnType<typeof geometry>>) =>
        frame.viewportBottom + (name === "phone" ? frame.bottom - frame.scrollTop : 0);
      const firstPaint = await geometry(page);
      expect(Math.abs(firstPaint.footBottom - expectedFoot(firstPaint))).toBeLessThanOrEqual(1);
      expect(firstPaint.footLeft).toBe(0);
      expect(firstPaint.footRight).toBe(firstPaint.viewportWidth);
      await expect(page.locator("[data-paper-foot-wash]")).toHaveCSS("opacity", "1");
      await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
      await page.evaluate(() => document.fonts.ready);
      const initial = await geometry(page);
      if (path === "/bookshelf") {
        await holdPull(page, travel);
        expect((await geometry(page)).scrollTop).toBe(0);
        await expect(page.locator("[data-paper-foot-wash]")).toHaveCSS("opacity", "1");
        await expect(page.locator("[data-paper-overscroll]")).toHaveCSS("opacity", "0");
        return;
      }
      expect(initial.bottom).toBeGreaterThan(80);
      expect(Math.abs(initial.footBottom - expectedFoot(initial))).toBeLessThanOrEqual(1);
      for (const distance of [-initial.bottom / 2, -Math.min(80, initial.bottom), 0]) {
        await scrollFromEnd(page, distance);
        const frame = await geometry(page);
        expect(Math.abs(frame.footBottom - expectedFoot(frame))).toBeLessThanOrEqual(1);
        expect(frame.footLeft).toBe(0);
        expect(frame.footRight).toBe(frame.viewportWidth);
        // A long page of fractional rows can round to either side of a whole pixel.
        expect(Math.abs(frame.scrollHeight - initial.scrollHeight)).toBeLessThanOrEqual(1);
        await expect(page.locator("[data-paper-foot-wash]")).toHaveCSS("opacity", "1");
        await expect(page.locator("[data-paper-overscroll]")).toHaveCSS("opacity", "0");
      }

      await holdPull(page, 1);
      await expect(page.locator("[data-paper-overscroll]")).toHaveCSS("opacity", "1");

      // Small pulls must keep the same bottom anchor while the wash stretches.
      for (const distance of [1, 4, 10, 24, 48, travel, 24, 10, 4, 1]) {
        await holdPull(page, distance);
        const frame = await geometry(page);
        // The pull is separate from the scroll position, which stays at the end.
        expect(frame.scrollTop).toBeCloseTo(initial.bottom, 0);
        expect(frame.footBottom).toBeCloseTo(frame.viewportBottom, 0);
        expect(frame.sheetHeight).toBeCloseTo(initial.sheetHeight, 0);
        expect(Math.abs(frame.scrollHeight - initial.scrollHeight)).toBeLessThanOrEqual(1);
        expect(frame.sheetBottom).toBeLessThan(frame.viewportBottom);
        if (distance === travel) {
          expect(frame.viewportBottom - frame.sheetBottom).toBeCloseTo(lift, 0);
        }
      }

      await holdPull(page, travel);
      const frames = await page.evaluate(async () => {
        const pageWrap = document.querySelector<HTMLElement>(".page-wrap");
        const sheet = pageWrap?.querySelector<HTMLElement>(".panel-shell");
        const foot = pageWrap?.querySelector<HTMLElement>("[data-paper-foot-wash]");
        if (!pageWrap || !sheet || !foot) {
          throw new Error("Spring sampling needs the page, sheet, and footer wash");
        }
        const samples: { distance: number; footBottom: number }[] = [];
        sheet.dispatchEvent(new TouchEvent("touchend", { bubbles: true }));
        for (let frame = 0; frame < 120; frame += 1) {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
          const transform = getComputedStyle(sheet).transform;
          const distance = transform === "none" ? 0 : -new DOMMatrix(transform).m42;
          samples.push({ distance, footBottom: foot.getBoundingClientRect().bottom });
          if (distance === 0) break;
        }
        return samples;
      });

      expect(frames.length).toBeGreaterThan(1);
      expect(frames.at(-1)?.distance).toBe(0);
      let previousDistance = lift + 1;
      for (const frame of frames) {
        expect(frame.distance).toBeGreaterThanOrEqual(0);
        expect(frame.distance).toBeLessThanOrEqual(previousDistance);
        expect(frame.footBottom).toBeCloseTo(initial.viewportBottom, 0);
        previousDistance = frame.distance;
      }
      const settled = await geometry(page);
      expect(settled.sheetBottom).toBeCloseTo(settled.viewportBottom, 0);
      expect(Math.abs(settled.scrollHeight - initial.scrollHeight)).toBeLessThanOrEqual(1);
      await expect(page.locator("[data-paper-foot-wash]")).toHaveCSS("opacity", "1");
      await expect(page.locator("[data-paper-overscroll]")).toHaveCSS("opacity", "0");
    });
  }
}

/** Replay a wheel gesture and record how far the sheet lifts on every frame. */
function replayWheel(page: Page, events: [gap: number, deltaY: number][]) {
  return page.evaluate(async (gesture) => {
    const pageWrap = document.querySelector<HTMLElement>(".page-wrap");
    const sheet = pageWrap?.querySelector<HTMLElement>(".panel-shell");
    if (!pageWrap || !sheet) throw new Error("Wheel input needs the page and sheet");
    const bottom = pageWrap.scrollHeight - pageWrap.clientHeight;
    const start = performance.now();
    const samples: { time: number; lift: number; scrollTop: number }[] = [];
    const duration = gesture.reduce((total, [gap]) => total + gap, 0);
    let due = start;
    let next = 0;
    const resting = () => getComputedStyle(sheet).transform === "none";
    // Frames set the pace, so slow machines deliver late events together, as a browser does.
    // The sheet also returns more slowly there, so keep watching until it comes to rest.
    for (
      let elapsed = 0;
      elapsed < duration + 300 || (!resting() && elapsed < duration + 10_000);
      elapsed = performance.now() - start
    ) {
      const now = await new Promise<number>((resolve) => {
        requestAnimationFrame(resolve);
      });
      for (let event = gesture[next]; event && due + event[0] <= now; event = gesture[next]) {
        due += event[0];
        next += 1;
        const wheel = new WheelEvent("wheel", { bubbles: true, deltaY: event[1] });
        // The gesture's own clock, rather than this frame's.
        Object.defineProperty(wheel, "timeStamp", { value: due });
        sheet.dispatchEvent(wheel);
        pageWrap.scrollBy({ top: event[1], behavior: "instant" });
      }
      const transform = getComputedStyle(sheet).transform;
      samples.push({
        time: now - start,
        lift: transform === "none" ? 0 : -new DOMMatrix(transform).m42,
        scrollTop: pageWrap.scrollTop - bottom,
      });
    }
    return samples;
  }, events);
}

/** The furthest the sheet falls in one 60Hz frame, however long this machine's frames took. */
function fastestFall(samples: { time: number; lift: number }[]) {
  let fastest = 0;
  for (const [index, sample] of samples.entries()) {
    const previous = samples[index - 1];
    if (!previous || sample.time <= previous.time) continue;
    fastest = Math.max(fastest, ((previous.lift - sample.lift) / (sample.time - previous.time)) * (1000 / 60));
  }
  return fastest;
}

function turningPoints(samples: { lift: number }[]) {
  let turns = 0;
  let direction = 0;
  for (const [index, sample] of samples.entries()) {
    const change = sample.lift - (samples[index - 1]?.lift ?? 0);
    if (Math.abs(change) < 0.5) continue;
    if (Math.sign(change) !== direction) turns += 1;
    direction = Math.sign(change);
  }
  return turns;
}

for (const { name, from } of [
  { name: "from further up the page", from: -400 },
  { name: "at the end of the page", from: 0 },
]) {
  test(`a trackpad flick ${name} bounces once and lets go while its momentum runs on`, async ({ page }) => {
    await page.setViewportSize({ width: 1350, height: 480 });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    await scrollFromEnd(page, from);
    const flick: [number, number][] = [];
    for (let delta = 60; delta >= 1; delta *= 0.96) flick.push([16, Math.round(delta)]);
    // A Mac's momentum ends in stray single pixels, spaced wider than the release delay.
    flick.push([90, 1], [110, 1], [130, 1]);
    const samples = await replayWheel(page, flick);
    const lifted = samples.filter((sample) => sample.lift > 0);
    // The momentum runs on for well over a second, but the sheet is on its way back long before.
    const highest = samples.reduce((best, sample) => (sample.lift > best.lift ? sample : best));
    expect(highest.lift).toBeGreaterThan(20);
    expect(highest.time - (lifted[0]?.time ?? 0)).toBeLessThan(700);
    expect(fastestFall(samples)).toBeLessThan(12);
    // Up once and down once: nothing holds the sheet, drops it, and lifts it again.
    expect(turningPoints(samples)).toBe(2);
    expect(samples.at(-1)).toMatchObject({ lift: 0, scrollTop: 0 });
    for (const sample of samples) expect(sample.scrollTop).toBeLessThanOrEqual(0);
  });
}

for (const { name, events } of [
  { name: "a steady trackpad drag", events: Array.from({ length: 50 }, (): [number, number] => [16, 8]) },
  { name: "a slowly turned mouse wheel", events: Array.from({ length: 6 }, (): [number, number] => [140, 100]) },
]) {
  test(`${name} holds the sheet until it stops`, async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    await scrollFromEnd(page, 0);
    const samples = await replayWheel(page, events);
    const highest = samples.reduce((best, sample) => (sample.lift > best.lift ? sample : best));
    expect(highest.lift).toBeGreaterThan(80);
    expect(highest.time).toBeGreaterThan(700);
    expect(samples.at(-1)?.lift).toBe(0);
    // It settles back instead of dropping: a full stretch takes many frames to return.
    expect(fastestFall(samples)).toBeLessThan(12);
    const falling = samples.filter((sample) => sample.time > highest.time);
    expect(turningPoints([{ lift: highest.lift }, ...falling])).toBeLessThanOrEqual(2);
  });
}

test("the scrollbar reaches the end with the page, and stays away when the letter fits", async ({ page }) => {
  await page.setViewportSize({ width: 1350, height: 640 });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
  await page.evaluate(() => document.fonts.ready);
  await scrollFromEnd(page, 0);
  const thumb = page.locator("[data-overlay-scrollbar-viewport] [data-overlay-scrollbar-thumb=vertical]").first();
  await expect
    .poll(() => thumb.evaluate((element) => Math.abs(innerHeight - element.getBoundingClientRect().bottom)))
    .toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(thumb).toHaveAttribute("data-active", "false");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 700 } });

  test("Safari's toolbar carries the wash on, but only at the end of the letter", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    const edge = page.locator("[data-paper-foot-edge]");
    await expect(edge).toBeHidden();
    await scrollFromEnd(page, -100);
    await expect(edge).toBeHidden();
    await scrollFromEnd(page, 0);
    await expect(edge).toBeVisible();
    const box = await edge.evaluate((element) => {
      const { left, right, bottom } = element.getBoundingClientRect();
      const { position, backgroundColor } = getComputedStyle(element);
      return { left, right: innerWidth - right, bottom: innerHeight - bottom, position, backgroundColor };
    });
    expect(box).toMatchObject({ left: 0, right: 0, bottom: 0, position: "fixed" });
    // Safari ignores a translucent colour.
    expect(box.backgroundColor).toMatch(/^(?:rgb|color)\([^/]+\)$/);
    await page.goto("/bookshelf");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await scrollFromEnd(page, 0);
    await expect(edge).toBeHidden();
  });

  test("a stretched wash stays on the end of the page when the page scrolls back", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    await holdPull(page, 200);
    await scrollFromEnd(page, -60);
    const { footBottom } = await geometry(page);
    const canvas = await page
      .locator("[data-paper-overscroll]")
      .evaluate((element) => element.getBoundingClientRect().bottom);
    expect(Math.abs(canvas - footBottom)).toBeLessThanOrEqual(1);
  });

  test("the browser keeps its own bounce at the top of the letter", async ({ page }) => {
    await page.goto("/");
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-paper-overscroll-ready", "true");
    await expect(root).toHaveCSS("overscroll-behavior-y", "auto");
    await scrollFromEnd(page, 0);
    await expect(root).toHaveCSS("overscroll-behavior-y", "none");
    await page.evaluate(() => {
      scrollTo({ top: 0, behavior: "instant" });
    });
    await expect(root).toHaveCSS("overscroll-behavior-y", "auto");
  });

  test("a toolbar that resizes the window does not drop a pull", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    await holdPull(page, 200);
    const sheet = page.locator(".panel-shell");
    const held = await sheet.evaluate((element) => getComputedStyle(element).transform);
    expect(held).not.toBe("none");
    await page.setViewportSize({ width: 390, height: 660 });
    await expect.poll(() => page.evaluate(() => innerHeight)).toBe(660);
    await expect(sheet).toHaveCSS("transform", held);
  });

  test("the bookshelf's wash is painted at the foot of the sheet and nothing scrolls past it", async ({ page }) => {
    await page.goto("/bookshelf");
    await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
    await page.evaluate(() => document.fonts.ready);
    const initial = await geometry(page);
    expect(initial.footBottom).toBeCloseTo(initial.sheetBottom, 0);
    for (const distance of [-initial.bottom / 2, -80, 0, 200]) {
      await (distance > 0 ? holdPull(page, distance) : scrollFromEnd(page, distance));
      const frame = await geometry(page);
      // The wash moves with the paper it is painted on, and the page never grows to reveal it.
      expect(frame.footBottom).toBeCloseTo(frame.sheetBottom, 0);
      expect(frame.footLeft).toBe(0);
      expect(frame.footRight).toBe(frame.viewportWidth);
      expect(frame.scrollHeight).toBe(initial.scrollHeight);
      await expect(page.locator("[data-paper-foot-wash]")).toHaveCSS("opacity", "1");
      await expect(page.locator(".panel-shell")).toHaveCSS("transform", "none");
      await expect(page.locator("[data-paper-overscroll]")).toBeHidden();
    }
    const end = await geometry(page);
    expect(end.footBottom).toBeCloseTo(end.viewportBottom, 0);
  });
});

async function controlWashDecode(page: Page, fails: boolean) {
  await page.addInitScript((shouldReject) => {
    // The real method stays on the image under another name, so the stand-in can still call it.
    const original = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode");
    if (!original) throw new Error("The browser has no decode to stand in for");
    Object.defineProperty(HTMLImageElement.prototype, "originalDecode", original);
    Object.defineProperty(HTMLImageElement.prototype, "decode", {
      async value(this: HTMLImageElement & { originalDecode: HTMLImageElement["decode"] }) {
        if (this.src.includes("/generated/paper-wash")) {
          document.documentElement.dataset["paperWashDecode"] = shouldReject ? "failed" : "pending";
          if (shouldReject) throw new Error("Deliberate wash decode failure");
          await new Promise((resolve) => {
            document.addEventListener("test:release-wash-decode", resolve, { once: true });
          });
        }
        await this.originalDecode();
      },
    });
  }, fails);
}

test("a delayed wash decode keeps the resting wash visible until it can paint", async ({ page }) => {
  await controlWashDecode(page, false);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
  await page.evaluate(() => document.fonts.ready);
  await holdPull(page, 96);
  await expect(page.locator("html")).toHaveAttribute("data-paper-wash-decode", "pending");
  const foot = page.locator("[data-paper-foot-wash]");
  const decoration = page.locator("[data-paper-overscroll]");
  await expect(foot).toHaveCSS("opacity", "1");
  await expect(decoration).toHaveCSS("opacity", "0");
  const pending = await geometry(page);
  expect(pending.footBottom).toBeCloseTo(pending.viewportBottom, 0);

  await page.evaluate(() => document.dispatchEvent(new Event("test:release-wash-decode")));
  await expect(decoration).toHaveCSS("opacity", "1");
  await expect(foot).toHaveCSS("opacity", "0");
  const decoded = await geometry(page);
  expect(decoded.footBottom).toBeCloseTo(decoded.viewportBottom, 0);
  expect(decoded.scrollTop).toBe(pending.scrollTop);
  expect(decoded.sheetBottom).toBeCloseTo(pending.sheetBottom, 0);
});

test("a failed wash decode preserves the visible wash at the scroll boundary", async ({ page }) => {
  await controlWashDecode(page, true);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-paper-overscroll-ready", "true");
  await page.evaluate(() => document.fonts.ready);
  await holdPull(page, 96);
  await expect(page.locator("html")).toHaveAttribute("data-paper-wash-decode", "failed");
  await expect(page.locator("[data-paper-foot-wash]")).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-paper-overscroll]")).toHaveCSS("opacity", "0");
  const frame = await geometry(page);
  expect(frame.footBottom).toBeCloseTo(frame.viewportBottom, 0);
  expect(frame.scrollTop).toBeCloseTo(frame.bottom, 0);
  expect(frame.sheetBottom).toBeLessThan(frame.viewportBottom);
});

for (const mode of ["without JavaScript", "with reduced motion"]) {
  test.describe(mode, () => {
    test.use({
      javaScriptEnabled: mode !== "without JavaScript",
      reducedMotion: mode === "with reduced motion" ? "reduce" : "no-preference",
    });

    for (const viewport of [
      { width: 1350, height: 640 },
      { width: 820, height: 640 },
      { width: 390, height: 640 },
    ]) {
      test(`${viewport.width}px wash stays where it belongs ${mode}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto("/", { waitUntil: "domcontentloaded" });
        // Pinned to the window, except on a phone, where it is painted at the end of the page.
        const expectedFoot = (frame: Awaited<ReturnType<typeof geometry>>) =>
          frame.viewportBottom + (viewport.width <= 760 ? frame.bottom - frame.scrollTop : 0);
        const firstPaint = await geometry(page);
        expect(Math.abs(firstPaint.footBottom - expectedFoot(firstPaint))).toBeLessThanOrEqual(1);
        await page.evaluate(() => document.fonts.ready);
        const initial = await geometry(page);
        expect(initial.bottom).toBeGreaterThan(80);
        for (const distance of [-initial.bottom, -initial.bottom / 2, 0]) {
          await page.evaluate((top) => {
            const owner = matchMedia("(max-width: 760px)").matches
              ? document.scrollingElement
              : document.querySelector(".page-wrap");
            owner?.scrollTo({ top, behavior: "instant" });
          }, initial.bottom + distance);
          const frame = await geometry(page);
          expect(Math.abs(frame.footBottom - expectedFoot(frame))).toBeLessThanOrEqual(1);
          expect(frame.footLeft).toBe(0);
          expect(frame.footRight).toBe(frame.viewportWidth);
          expect(Math.abs(frame.scrollHeight - initial.scrollHeight)).toBeLessThanOrEqual(1);
          await expect(page.locator("[data-paper-foot-wash]")).toHaveCSS("opacity", "1");
        }
      });
    }
  });
}
