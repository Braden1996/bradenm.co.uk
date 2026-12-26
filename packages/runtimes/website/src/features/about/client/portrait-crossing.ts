import { detach } from "@bradenm/browser-kit/detach";
import { STAGE_WIDTH } from "@bradenm/portrait-canvas/look";
import type { CrossingLayout, PortraitRenderer } from "@bradenm/portrait-canvas/portrait-renderer";
import { meetPlaces } from "@bradenm/portrait-dots/meet-places";
import { smoothstep } from "@bradenm/portrait-dots/story-pose";

import type { AboutRoom } from "../lib/about-room";
import { drawShelf, findBooks } from "./shelf-picture";

const CROSSING_SECONDS = 1.25;
/** One late frame does not make the dots jump, and a machine that is always late still gets there. */
const LONGEST_STEP = 0.1;
/** The other room has this long to be laid out, and then its books to arrive. After that it is simply shown. */
const LONGEST_WAIT_MS = 600;
/** Dots overlap a little where they land, so that no paper shows between them. */
const LANDED_SHARE = 0.86;
const ALREADY_LEAVING = 0.1;
const MOST_PIXELS = 6_000_000;
const INTERRUPTIONS = ["pointerdown", "wheel", "touchmove", "keydown", "resize"] as const;

export interface PortraitCrossing {
  /** Call as the rooms start to change, while the old one is still in place. */
  begin: (room: AboutRoom) => void;
  isRunning: () => boolean;
  finish: () => void;
}

interface Run {
  /** Where the dots are going: 1 is the shelf. */
  target: 0 | 1;
  progress: number;
  layout?: CrossingLayout;
  readonly stop: AbortController;
}

/** As sharp as the portrait itself, unless the window is so large that filling it would cost frames. */
const pixelRatio = () => Math.min(2, Math.sqrt(MOST_PIXELS / (innerWidth * innerHeight)));
const books = () => roomElement("bookshelf")?.querySelector<HTMLElement>("[data-atlas-stage]");

function layoutFor(stage: DOMRect, landedSize: number): CrossingLayout {
  return {
    stage: { left: stage.left, top: stage.top, scale: stage.width / STAGE_WIDTH },
    shelf: [0, 0, innerWidth, innerHeight],
    window: { width: innerWidth, height: innerHeight },
    pixelRatio: pixelRatio(),
    landedSize,
  };
}

/** Calls `step` every frame until it answers that it is done, or until nobody wants it any more. */
function everyFrame(signal: AbortSignal, step: (now: number) => boolean) {
  return new Promise<void>((resolve) => {
    const tick = (now: number) => {
      if (signal.aborted || step(now)) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const nextFrame = (signal: AbortSignal) => everyFrame(signal, () => true);

/** Answers once the longest wait is over, for something that may never come. */
const tooLate = () =>
  new Promise<undefined>((resolve) => {
    setTimeout(resolve, LONGEST_WAIT_MS);
  });

const roomElement = (room: AboutRoom) => document.querySelector<HTMLElement>(`[data-about-room="${room}"]`);

/** Waits until a room has its place on the sheet, where it can be measured before it can be seen. */
async function roomInPlace(room: AboutRoom, signal: AbortSignal) {
  const latest = performance.now() + LONGEST_WAIT_MS;
  let found: HTMLElement | undefined;
  await everyFrame(signal, (now) => {
    const element = roomElement(room);
    if (element && element.getClientRects().length > 0 && element.offsetHeight > 0) found = element;
    return found !== undefined || now > latest;
  });
  return signal.aborted ? undefined : found;
}

/**
 * Carries the portrait's dots over to the books and back. The rooms change underneath exactly as they would without
 * it. This only plays on top, in the portrait's own canvas, so the shelf never starts any graphics of its own.
 */
export function createPortraitCrossing(
  canvas: HTMLCanvasElement,
  renderer: PortraitRenderer,
  finished: () => void,
): PortraitCrossing {
  const clip = canvas.parentElement;
  let run: Run | undefined;

  function draw({ layout, progress }: Run, now: number) {
    if (!layout) return;
    renderer.cross(
      {
        progress,
        seconds: now / 1000,
        fade: 1 - smoothstep(0.93, 1, progress),
        paintFade: 1 - smoothstep(0, 0.22, progress),
      },
      layout,
    );
    const shelf = books();
    if (shelf) shelf.style.opacity = smoothstep(0.8, 0.98, progress).toFixed(3);
  }

  function coverWindow() {
    const ratio = pixelRatio();
    canvas.dataset["crossing"] = "";
    canvas.width = Math.round(innerWidth * ratio);
    canvas.height = Math.round(innerHeight * ratio);
    document.body.append(canvas);
  }

  function finish() {
    if (!run) return;
    run.stop.abort();
    run = undefined;
    delete canvas.dataset["crossing"];
    clip?.prepend(canvas);
    books()?.style.removeProperty("opacity");
    finished();
  }

  /** Gives every dot a place on the books, a step a frame so that the rooms keep moving meanwhile. */
  async function land(found: ReturnType<typeof findBooks>, signal: AbortSignal) {
    const arrived = await Promise.race([found, tooLate()]);
    if (!arrived || signal.aborted) return undefined;
    const picture = drawShelf(arrived);
    await nextFrame(signal);
    if (!picture || signal.aborted) return undefined;
    const { places, solidShare } = meetPlaces(renderer.startOf, renderer.crossers, picture.coverage);
    await nextFrame(signal);
    if (signal.aborted) return undefined;
    renderer.land(picture.canvas, places);
    return Math.sqrt((solidShare * innerWidth * innerHeight) / renderer.crossers) * LANDED_SHARE;
  }

  async function toShelf(current: Run, stage: DOMRect) {
    const { signal } = current.stop;
    coverWindow();
    current.layout = layoutFor(stage, 1);
    draw(current, performance.now());
    const shelf = await roomInPlace("bookshelf", signal);
    if (!shelf) return false;
    // Measured after the shelf has fitted itself to the room it has just been given.
    await nextFrame(signal);
    const landedSize = await land(findBooks(shelf), signal);
    if (landedSize === undefined) return false;
    current.layout = layoutFor(stage, landedSize);
    return true;
  }

  async function toLetter(current: Run, found: ReturnType<typeof findBooks>) {
    const { signal } = current.stop;
    coverWindow();
    const letter = await roomInPlace("letter", signal);
    if (!letter || !clip) return false;
    const shift = new DOMMatrix(getComputedStyle(letter).transform);
    const box = clip.getBoundingClientRect();
    const stage = new DOMRect(box.x - shift.e, box.y - shift.f, box.width, box.height);
    const landedSize = await land(found, signal);
    if (landedSize === undefined) return false;
    current.layout = layoutFor(stage, landedSize);
    return true;
  }

  function play(current: Run) {
    let last = performance.now();
    return everyFrame(current.stop.signal, (now) => {
      const step = Math.min(LONGEST_STEP, Math.max(0, (now - last) / 1000)) / CROSSING_SECONDS;
      last = now;
      current.progress = Math.min(1, Math.max(0, current.progress + (current.target === 1 ? step : -step)));
      draw(current, now);
      return current.progress === current.target;
    });
  }

  /** Anything a reader does to the page ends the crossing, because the page is already theirs. */
  function interrupt({ target, type }: Event) {
    // Except that another tab turns the dots round.
    const tab = type !== "resize" && target instanceof Element && target.closest("[data-site-menu-path]");
    if (!tab) finish();
  }

  async function carry(current: Run, stage: DOMRect, shelf: HTMLElement | null) {
    try {
      const ready = current.target === 1 || !shelf ? toShelf(current, stage) : toLetter(current, findBooks(shelf));
      if (await ready) await play(current);
    } catch (error) {
      console.warn("about-portrait: changing rooms without the dots", error);
    } finally {
      if (run === current) finish();
    }
  }

  function begin(room: AboutRoom) {
    const target = room === "bookshelf" ? 1 : 0;
    if (run) {
      // A change of mind half-way turns the dots round. Before they have set off there is nothing to turn.
      if (run.layout) run.target = target;
      else finish();
      return;
    }
    const current: Run = { target, progress: 1 - target, stop: new AbortController() };
    const shelf = roomElement("bookshelf");
    const stage = canvas.getBoundingClientRect();
    if (target === 0 && !shelf) return;
    // After a slow wait the ink is already lifting, and the drawing with it. Bringing it back would be a jolt.
    if (Number(roomElement("letter")?.style.getPropertyValue("--drain")) > ALREADY_LEAVING && target === 1) return;
    run = current;
    for (const name of INTERRUPTIONS) {
      window.addEventListener(name, interrupt, { capture: true, passive: true, signal: current.stop.signal });
    }
    detach(carry(current, stage, shelf));
  }

  return { begin, isRunning: () => run !== undefined, finish };
}
