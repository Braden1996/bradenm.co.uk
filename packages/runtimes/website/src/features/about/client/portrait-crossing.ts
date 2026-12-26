import { detach } from "@bradenm/browser-kit/detach";
import { STAGE_WIDTH } from "@bradenm/portrait-canvas/look";
import type { CrossingLayout, PortraitRenderer } from "@bradenm/portrait-canvas/portrait-renderer";
import { meetPlaces } from "@bradenm/portrait-dots/meet-places";
import { smoothstep } from "@bradenm/portrait-dots/story-pose";

import type { AboutRoom, RoomCarry } from "../lib/about-room";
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
/** What a crossing that ends early still had to show comes up this quickly. */
const CATCH_UP_MS = 180;
const INTERRUPTIONS = ["pointerdown", "wheel", "touchmove", "keydown", "resize"] as const;

export interface PortraitCrossing {
  /** Call as the rooms start to change, while the old one is still in place. Answers if the dots will cross. */
  begin: (room: AboutRoom) => RoomCarry | undefined;
  isRunning: () => boolean;
  finish: () => void;
}

/** Something that will have happened, and the way to say so. */
interface Moment {
  readonly passed: Promise<void>;
  readonly pass: () => void;
}

interface Run {
  /** Where the dots are going: 1 is the shelf. */
  target: 0 | 1;
  progress: number;
  layout?: CrossingLayout;
  readonly stop: AbortController;
  readonly inPlace: Moment;
  readonly over: Moment;
}

/** As sharp as the portrait itself, unless the window is so large that filling it would cost frames. */
const pixelRatio = () => Math.min(2, Math.sqrt(MOST_PIXELS / (innerWidth * innerHeight)));
const books = () => roomElement("bookshelf")?.querySelector<HTMLElement>("[data-atlas-stage]");
/** Everything in the letter but the dots, which are in a canvas of their own by now. */
const words = () => roomElement("letter")?.querySelector<HTMLElement>("[data-about-portrait]");

/**
 * Each room's own print waits under the dots and comes up where it will stay, once they have left its place or
 * filled it. Any earlier and it is read through a cloud of dots; any movement and it slides about beneath them.
 */
function showPrint(progress: number) {
  const shelf = books();
  const letter = words();
  if (shelf) shelf.style.opacity = smoothstep(0.8, 0.98, progress).toFixed(3);
  if (letter) letter.style.opacity = (1 - smoothstep(0.14, 0.42, progress)).toFixed(3);
}

/** Leaves both rooms as the page has them. If the print of the one on show was still waiting, it comes up now. */
function releasePrint(target: Run["target"]) {
  const shown = target === 1 ? books() : words();
  const opacity = shown?.style.opacity ?? "";
  for (const print of [books(), words()]) print?.style.removeProperty("opacity");
  if (opacity !== "" && Number(opacity) < 1) shown?.animate([{ opacity }, { opacity: 1 }], CATCH_UP_MS);
}

function layoutFor(stage: DOMRect, landedSize: number): CrossingLayout {
  return {
    stage: { left: stage.left, top: stage.top, scale: stage.width / STAGE_WIDTH },
    shelf: [0, 0, innerWidth, innerHeight],
    window: { width: innerWidth, height: innerHeight },
    pixelRatio: pixelRatio(),
    landedSize,
  };
}

function createMoment(): Moment {
  let settle: (() => void) | undefined;
  const passed = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return { passed, pass: () => settle?.() };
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
  const foot = clip?.parentElement?.querySelector<HTMLElement>(".about-portrait__foot-clip");
  let run: Run | undefined;

  function draw({ layout, progress }: Run, now: number) {
    showPrint(progress);
    if (!layout) return;
    renderer.cross(
      {
        progress,
        seconds: now / 1000,
        // The arm holds its pose, and the spoon goes and comes back dot by dot.
        drawnAtHome: 1 - smoothstep(0, 0.13, progress),
        fade: 1 - smoothstep(0.93, 1, progress),
      },
      layout,
    );
  }

  function coverWindow() {
    const ratio = pixelRatio();
    canvas.dataset["crossing"] = "";
    canvas.width = Math.round(innerWidth * ratio);
    canvas.height = Math.round(innerHeight * ratio);
    // The stroke at the foot is drawn with the dots now, which carry its paint away.
    if (foot) foot.style.visibility = "hidden";
    // Beneath the header and the search, which stay put and stay whole while the dots pass.
    (clip?.closest(".page-wrap") ?? document.body).append(canvas);
  }

  function finish() {
    if (!run) return;
    const { inPlace, over, stop, target } = run;
    stop.abort();
    run = undefined;
    delete canvas.dataset["crossing"];
    clip?.prepend(canvas);
    foot?.style.removeProperty("visibility");
    releasePrint(target);
    finished();
    inPlace.pass();
    over.pass();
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
    current.inPlace.pass();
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
    // The letter's words wait from the start, and the books stay until the dots can stand in for them.
    draw(current, performance.now());
    const letter = await roomInPlace("letter", signal);
    if (!letter || !clip) return false;
    const stage = clip.getBoundingClientRect();
    const landedSize = await land(found, signal);
    if (landedSize === undefined) return false;
    current.layout = layoutFor(stage, landedSize);
    draw(current, performance.now());
    current.inPlace.pass();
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

  function begin(room: AboutRoom): RoomCarry | undefined {
    const target = room === "bookshelf" ? 1 : 0;
    if (run) {
      // A change of mind half-way turns the dots round. Before they have set off there is nothing to turn.
      if (run.layout) {
        run.target = target;
        return { inPlace: run.inPlace.passed, over: run.over.passed };
      }
      finish();
      return undefined;
    }
    const current: Run = {
      target,
      progress: 1 - target,
      stop: new AbortController(),
      inPlace: createMoment(),
      over: createMoment(),
    };
    const shelf = roomElement("bookshelf");
    const stage = canvas.getBoundingClientRect();
    if (target === 0 && !shelf) return undefined;
    // After a slow wait the ink is already lifting, and the drawing with it. Bringing it back would be a jolt.
    if (Number(roomElement("letter")?.style.getPropertyValue("--drain")) > ALREADY_LEAVING && target === 1)
      return undefined;
    run = current;
    for (const name of INTERRUPTIONS) {
      window.addEventListener(name, interrupt, { capture: true, passive: true, signal: current.stop.signal });
    }
    detach(carry(current, stage, shelf));
    return { inPlace: current.inPlace.passed, over: current.over.passed };
  }

  return { begin, isRunning: () => run !== undefined, finish };
}
