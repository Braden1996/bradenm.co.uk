import { detach } from "@bradenm/browser-kit/detach";
import {
  readEnhancementTier,
  reportWebGLFailure,
  watchEnhancementPolicy,
} from "@bradenm/browser-kit/enhancement-policy";
import { STAGE_HEIGHT, STAGE_WIDTH } from "@bradenm/portrait-canvas/look";
import {
  createPortraitRenderer,
  getPortraitContext,
  type PortraitRenderer,
} from "@bradenm/portrait-canvas/portrait-renderer";
import type { BrushPoint } from "@bradenm/portrait-dots/brush-path";
import { gelatoStory } from "@bradenm/portrait-dots/gelato-story";
import { smoothstep } from "@bradenm/portrait-dots/story-pose";

import { createPortraitPaintSmear } from "../lib/about-paint-smear";
import { LETTER_AWAY } from "../lib/about-room";
import { createPortraitMeal } from "../lib/portrait-meal";
import { loadPortraitArtwork } from "./portrait-artwork";
import { createPortraitBrush } from "./portrait-brush";
import { createPortraitCrossing, type PortraitCrossing } from "./portrait-crossing";

const MIDDLE: BrushPoint = [STAGE_WIDTH / 2, STAGE_HEIGHT / 2];
/** Left alone this long the dots calm down, and once they are still the page stops drawing them. */
const CALM_AFTER = 5;
const CALMING_SECONDS = 2;
const ASLEEP_AFTER = 9;
/** They wake from the still image this slowly, so that nobody sees one replace the other. */
const WAKING_SECONDS = 1.2;
const RING_PUSH = 30;
const RING_SECONDS = 1.5;
const LIGHT_FRAME_MS = 1000 / 30;
/** Drawn at this density on every screen. With fewer pixels the smallest dots run together and darken the drawing. */
const PIXEL_RATIO = 2;
const WIDEST_CANVAS = 2400;
const RESIZE_SETTLE_MS = 150;

/** What exists only once there are dots to draw. */
interface LivePortrait {
  readonly renderer: PortraitRenderer;
  readonly smear: ReturnType<typeof createPortraitPaintSmear>;
  readonly crossing: PortraitCrossing;
}

const controllers = new WeakMap<HTMLElement, () => void>();
const active = new Set<() => void>();
let lifecycleBound = false;

/**
 * Brings the still portrait to life: its dots move by themselves, part for the pointer, and eat as it travels. The
 * still image is what the page is served with, and what it falls back to when anything here cannot run.
 */
function startPortrait(root: HTMLElement, canvas: HTMLCanvasElement, frame: HTMLElement) {
  // The whole figure listens, so that a sweep that begins on its margin still parts the dots.
  const surface = frame.closest<HTMLElement>(".about-portrait") ?? frame;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const meal = createPortraitMeal(gelatoStory);
  let tier = readEnhancementTier();
  let live: LivePortrait | undefined;
  let loading: AbortController | undefined;
  let unavailable = false;
  let inRoom = !root.closest(LETTER_AWAY);
  let inView = !("IntersectionObserver" in globalThis);
  let shown = false;
  let animation = 0;
  let last = 0;
  let quiet = 0;
  let awake = 0;
  let ring = { x: 0, y: 0, age: 0, push: 0 };
  let resizing = 0;
  let cssWidth = 0;

  const mayMove = () => !unavailable && !signal.aborted && tier !== "static" && inRoom && inView && !document.hidden;
  const brush = createPortraitBrush(
    surface,
    {
      isLive: () => shown && mayMove() && !live?.crossing.isRunning(),
      onClick: (at) => {
        if (shown && mayMove()) startAgain(at ?? MIDDLE);
      },
      onStir: stir,
      onTravel: meal.travel,
      toStage(x, y) {
        const box = canvas.getBoundingClientRect();
        const scale = STAGE_WIDTH / (box.width || STAGE_WIDTH);
        return [(x - box.left) * scale, (y - box.top) * scale];
      },
    },
    signal,
  );

  function show() {
    shown = true;
    root.dataset["motionReady"] = "true";
  }
  function showStill() {
    shown = false;
    awake = 0;
    delete root.dataset["motionReady"];
  }

  function stir() {
    quiet = 0;
    run();
  }

  /** A click sends a ring out through the dots, and the meal starts again. */
  function startAgain([x, y]: BrushPoint) {
    live?.smear.reset();
    live?.renderer.smear(undefined);
    ring = { x, y, age: 0, push: RING_PUSH };
    meal.startAgain();
    stir();
  }

  /** The canvas keeps its size while the window is dragged, because a new size clears it. */
  function fit() {
    cssWidth = canvas.clientWidth;
    if (cssWidth === 0) return;
    const pixels = Math.min(WIDEST_CANVAS, Math.round(cssWidth * PIXEL_RATIO));
    if (canvas.width === pixels) return;
    canvas.width = pixels;
    canvas.height = Math.round((pixels * STAGE_HEIGHT) / STAGE_WIDTH);
  }

  function moveBrush({ renderer, smear }: LivePortrait, seconds: number) {
    const { lifts, scale, segments } = brush.take(seconds);
    let smeared = false;
    for (const { segment } of segments) {
      const [fromX, fromY, toX, toY] = segment;
      if (smear.move([fromX, fromY], [toX, toY])) smeared = true;
    }
    if (smeared) renderer.smear(smear.canvas);
    if (lifts) smear.lift();
    // About as wide as a fingertip on the smallest screens.
    const radius = Math.min(32, Math.max(22, (7 * STAGE_WIDTH) / (cssWidth || STAGE_WIDTH)));
    renderer.brush(seconds, segments, radius * scale);
  }

  function drawFrame(portrait: LivePortrait, seconds: number) {
    const moment = meal.step(seconds);
    quiet = meal.isMoving() ? 0 : quiet + seconds;
    awake = shown ? Math.min(1, awake + seconds / WAKING_SECONDS) : 0;
    if (ring.push > 0) {
      const age = ring.age + seconds;
      ring = { ...ring, age, push: RING_PUSH * Math.max(0, 1 - age / RING_SECONDS) ** 1.5 };
    }
    moveBrush(portrait, seconds);
    const calm = smoothstep(CALM_AFTER, CALM_AFTER + CALMING_SECONDS, quiet);
    portrait.renderer.draw({ ...moment, life: smoothstep(0, 1, awake) * (1 - calm), carry: 1, ring }, seconds);
  }

  const isBusy = ({ renderer }: LivePortrait) =>
    quiet < ASLEEP_AFTER || ring.push > 0 || brush.isBusy() || (!renderer.brushSettled() && !brush.isResting());

  function tick(now: number) {
    animation = 0;
    if (!live || !mayMove() || live.crossing.isRunning()) return;
    if (tier === "light" && now - last < LIGHT_FRAME_MS - 1) {
      animation = requestAnimationFrame(tick);
      return;
    }
    const seconds = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
    last = now;
    drawFrame(live, seconds);
    // The first frame is the still image over again, so the two change places unseen.
    if (!shown) show();
    if (isBusy(live)) animation = requestAnimationFrame(tick);
  }
  function run() {
    if (animation !== 0 || !live || !mayMove() || live.crossing.isRunning()) return;
    last = performance.now() - LIGHT_FRAME_MS;
    animation = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(animation);
    animation = 0;
  }

  /** The canvas is back in its place after the dots have crossed, with nothing on it. */
  function comeHome() {
    fit();
    brush.clear();
    if (live && cssWidth > 0 && tier !== "static") drawFrame(live, 0.001);
    quiet = 0;
    sync();
  }

  function giveUp() {
    unavailable = true;
    surface.dataset["enhancementUnavailable"] = "";
    surface.setAttribute("role", "img");
    surface.removeAttribute("tabindex");
    surface.setAttribute("aria-label", "Braden smiling while eating gelato, rendered as a typographic portrait.");
    loading?.abort();
    stop();
    live?.crossing.finish();
    live?.renderer.destroy();
    live = undefined;
    showStill();
  }

  async function load(wanted: AbortSignal) {
    const artwork = await loadPortraitArtwork(frame, wanted);
    if (wanted.aborted) return;
    fit();
    const renderer = await createPortraitRenderer(canvas, artwork, wanted);
    if (wanted.aborted) return;
    if (!renderer) throw new Error("The portrait could not be drawn here");
    live = {
      renderer,
      smear: createPortraitPaintSmear(artwork.images, artwork.dots.shapes),
      crossing: createPortraitCrossing(canvas, renderer, comeHome),
    };
    run();
  }

  function ensureLive() {
    if (live || loading || !mayMove() || !surface.hasAttribute("data-enhancement-requested")) return;
    // Asked of the canvas itself, before anything is fetched for it.
    if (!getPortraitContext(canvas)) {
      giveUp();
      reportWebGLFailure();
      return;
    }
    const request = new AbortController();
    loading = request;
    detach(
      load(request.signal)
        .catch((error: unknown) => {
          if (request.signal.aborted) return;
          console.warn("about-portrait: keeping the still image", error);
          giveUp();
        })
        .finally(() => {
          loading = undefined;
          if (request.signal.aborted) sync();
        }),
    );
  }

  /** Fits what is running to what the page and the reader allow at the moment. */
  function sync() {
    if (unavailable || signal.aborted) return;
    tier = readEnhancementTier();
    if (mayMove()) {
      ensureLive();
      if (live && !live.crossing.isRunning()) fit();
      run();
      return;
    }
    if (!live) loading?.abort();
    stop();
    if (tier === "static" || document.hidden) live?.crossing.finish();
    if (tier === "static") showStill();
    if (!live?.crossing.isRunning()) brush.clear();
  }

  surface.addEventListener(
    "site:portrait-intent",
    () => {
      const x = Number.parseFloat(surface.dataset["enhancementTouchX"] ?? "");
      const y = Number.parseFloat(surface.dataset["enhancementTouchY"] ?? "");
      if (Number.isFinite(x) && Number.isFinite(y)) brush.adoptTouch(x, y);
      sync();
    },
    { signal },
  );
  canvas.addEventListener(
    "webglcontextlost",
    (event) => {
      event.preventDefault();
      giveUp();
      reportWebGLFailure();
    },
    { signal },
  );
  document.addEventListener("visibilitychange", sync, { signal });
  watchEnhancementPolicy(sync, signal);
  document.addEventListener(
    "site:room-change",
    ({ detail: { animated, carryOver, phase, room } }) => {
      // The dots cross only if they are there to be seen leaving, or have left before.
      const seen = shown && !document.hidden && (inView || room === "letter");
      if (phase === "start" && animated && seen && readEnhancementTier() !== "static") {
        stop();
        const carry = live?.crossing.begin(room);
        if (carry) carryOver?.(carry);
      }
      inRoom = room === "letter";
      if (!inRoom || phase === "settled") sync();
    },
    { signal },
  );

  function refit() {
    window.clearTimeout(resizing);
    resizing = window.setTimeout(() => {
      if (!live || !mayMove() || live.crossing.isRunning()) return;
      fit();
      stir();
    }, RESIZE_SETTLE_MS);
  }
  const resizes = new ResizeObserver(refit);
  resizes.observe(frame);
  window.addEventListener("resize", refit, { signal });
  const views = new IntersectionObserver(
    ([entry]) => {
      inView = entry?.isIntersecting ?? true;
      sync();
    },
    { threshold: 0.05 },
  );
  views.observe(frame);
  sync();

  return () => {
    lifetime.abort();
    loading?.abort();
    window.clearTimeout(resizing);
    resizes.disconnect();
    views.disconnect();
    stop();
    live?.crossing.finish();
    live?.renderer.destroy();
  };
}

function startRequestedPortraits() {
  for (const root of document.querySelectorAll<HTMLElement>("[data-about-portrait]")) {
    if (controllers.has(root) || !root.querySelector("[data-enhancement-requested]")) continue;
    const canvas = root.querySelector<HTMLCanvasElement>("[data-about-portrait-canvas]");
    const frame = root.querySelector<HTMLElement>(".about-portrait__frame");
    if (!canvas || !frame) continue;
    const end = startPortrait(root, canvas, frame);
    controllers.set(root, end);
    active.add(end);
  }
}

export function bindAboutPortraitLifecycle() {
  startRequestedPortraits();
  if (lifecycleBound) return;
  lifecycleBound = true;
  window.addEventListener("pagehide", (event) => {
    // A page kept for the way back keeps its portrait too.
    if (event.persisted) return;
    for (const end of active) end();
    active.clear();
  });
}
