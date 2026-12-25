import { createGlassRenderer, type Drop, type GlassRenderer, SCENE_REACH } from "./glass-renderer";
import { coversUnder, type PlacedCover, type Spring, stepSpring } from "./glass-scene";

/*
 * Lays a lens in every piece of glass on a phone and keeps it true while the page moves under it.
 * It draws only when something has changed: a scroll, a finger, a menu opening. At rest it does nothing.
 */

const MAX_DENSITY = 3;
/** As far as Connect can pour below the bar, spring and all. */
const ROOM_BELOW = 120;
/** Long enough for any opening; a pseudo-element that is interrupted does not always say so. */
const LONGEST_MOVE = 1200;

interface Lens {
  element: HTMLElement;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  /** Where the canvas was last put. */
  place: string;
  press: Spring & { x: number; y: number; held: boolean };
}

const phone = window.matchMedia("(max-width: 760px)");
const lenses = new Map<HTMLElement, Lens>();
let renderer: GlassRenderer | undefined;
let covers: PlacedCover<HTMLImageElement>[] = [];
let bound = false;
let stale = true;
let frame = 0;
let movingUntil = 0;
let lastFrame = 0;

function request() {
  frame ||= requestAnimationFrame(render);
}

function measureCovers() {
  covers = [];
  // The shelf keeps its layout behind the letter, where none of it is under the glass.
  for (const image of document.querySelectorAll<HTMLImageElement>('[data-room="bookshelf"] .atlas-book__mobile img')) {
    const { left, top, width, height } = image.getBoundingClientRect();
    if (width > 0) covers.push({ height, source: image, width, x: left + scrollX, y: top + scrollY });
  }
}

const pixels = (value: string) => Number.parseFloat(value) || 0;

/** What has poured out of the glass this moment; the stylesheet works out the shape. */
function dropOf(style: CSSStyleDeclaration, width: number): Drop {
  const length = (name: string) => pixels(style.getPropertyValue(`--drop-${name}`));
  return {
    depth: length("depth"),
    heel: Math.max(0, length("heel")),
    left: width - length("width"),
    right: width,
    shoulder: length("shoulder"),
    toe: length("toe"),
  };
}

function drawLens(lens: Lens, renderWith: GlassRenderer, veil: number) {
  const { element, canvas, context, press } = lens;
  const visible = element.offsetWidth > 0 && element.checkVisibility({ visibilityProperty: true });
  if (canvas.hidden === visible) canvas.hidden = !visible;
  if (!visible) return;

  const style = getComputedStyle(element);
  const width = element.offsetWidth;
  const pane = { height: element.offsetHeight, width, x: 0, y: 0 };
  const drop = dropOf(style, width);
  // The room for the whole menu is taken at once: giving a canvas a new size every frame of the
  // opening throws its memory away every frame.
  const height = pane.height + (drop.depth > 0 ? ROOM_BELOW : 0);
  const density = Math.min(MAX_DENSITY, devicePixelRatio);
  const columns = Math.round(width * density);
  const rows = Math.round(height * density);
  if (canvas.width !== columns) canvas.width = columns;
  if (canvas.height !== rows) canvas.height = rows;
  // Written only when it differs: a style set again still costs the next lens a layout to read past.
  const place = `left:0;top:0;width:${width}px;height:${height}px`;
  if (lens.place !== place) {
    lens.place = place;
    canvas.style.cssText = place;
  }

  const box = element.getBoundingClientRect();
  const stage = { height, width, x: box.left, y: box.top };
  const near = coversUnder(covers, stage, scrollY, SCENE_REACH);
  renderWith.draw(context, {
    canvas: stage,
    covers: near.filter(({ source }) => source.complete && source.naturalWidth > 1),
    // Over the shelf the shoulder hides the page it is bending. Over writing it lets the words through.
    ground: covers.length > 0 ? 0.92 : 0.3,
    tint: Number.parseFloat(style.getPropertyValue("--glass-tint")) || 0.44,
    light: -2.2 + 0.7 * Math.sin(scrollY / 420),
    drop,
    pane,
    press: { strength: press.value, x: press.x - stage.x, y: press.y - stage.y },
    radius: Math.min(pane.height / 2, pixels(style.borderTopLeftRadius)),
    scrollY,
    veil,
  });
}

function render(now: number) {
  frame = 0;
  if (!renderer || !phone.matches) return;
  if (stale) {
    stale = false;
    measureCovers();
  }
  const seconds = lastFrame ? (now - lastFrame) / 1000 : 1 / 60;
  let moving = now < movingUntil;
  const head = document.querySelector<HTMLElement>(".about-template__veil");
  const veil = head ? Math.max(0, head.getBoundingClientRect().bottom) : 0;
  for (const lens of lenses.values()) {
    const { press } = lens;
    const target = press.held ? 1 : 0;
    Object.assign(press, stepSpring(press, target, seconds));
    moving ||= press.value !== target;
    drawLens(lens, renderer, veil);
  }
  lastFrame = moving ? now : 0;
  if (moving) request();
}

function remeasure() {
  stale = true;
  request();
}

const pageSize = new ResizeObserver(remeasure);
// Searching reorders the shelf, which need not change its height.
const shelfOrder = new MutationObserver(remeasure);

/** Find the glass and the shelf that are on the page now; a change of room brings others. */
function collect() {
  for (const [element, { canvas }] of lenses) {
    if (element.isConnected) continue;
    canvas.remove();
    lenses.delete(element);
  }
  for (const element of document.querySelectorAll<HTMLElement>(".liquid-glass")) {
    if (lenses.has(element)) continue;
    const canvas = document.createElement("canvas");
    canvas.className = "liquid-glass__lens";
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    if (!context) continue;
    element.append(canvas);
    const press = { held: false, value: 0, velocity: 0, x: 0, y: 0 };
    lenses.set(element, { canvas, context, element, place: "", press });
  }
  pageSize.disconnect();
  pageSize.observe(document.body);
  shelfOrder.disconnect();
  const shelf = document.querySelector(".atlas-track");
  if (shelf) shelfOrder.observe(shelf, { childList: true });
  remeasure();
}

function putAway() {
  cancelAnimationFrame(frame);
  frame = 0;
  pageSize.disconnect();
  shelfOrder.disconnect();
  for (const { canvas } of lenses.values()) canvas.remove();
  lenses.clear();
  renderer?.destroy();
  renderer = undefined;
}

function glassUnder(event: Event) {
  const element = event.target instanceof Element ? event.target.closest<HTMLElement>(".liquid-glass") : null;
  return element ? lenses.get(element) : undefined;
}

function bind() {
  if (bound) return;
  bound = true;
  const passive = { passive: true };
  window.addEventListener("scroll", request, passive);
  window.addEventListener("resize", remeasure, passive);
  // A cover that arrives late is already placed; it only needs to be drawn.
  document.addEventListener("load", request, { capture: true, passive: true });
  document.addEventListener("transitionrun", (event) => {
    if (!glassUnder(event)) return;
    movingUntil = performance.now() + LONGEST_MOVE;
    request();
  });
  for (const type of ["pointerdown", "pointermove"] as const) {
    document.addEventListener(
      type,
      (event) => {
        const lens = glassUnder(event);
        if (!lens || (type === "pointermove" && !lens.press.held)) return;
        Object.assign(lens.press, { held: true, x: event.clientX, y: event.clientY });
        request();
      },
      passive,
    );
  }
  for (const type of ["pointerup", "pointercancel"] as const) {
    document.addEventListener(
      type,
      () => {
        for (const { press } of lenses.values()) press.held = false;
        request();
      },
      passive,
    );
  }
  document.addEventListener("site:room-change", (event) => {
    if (event.detail.phase !== "start" && renderer) collect();
  });
}

/** Returns whether the glass is being lensed; without WebGL the painted glass stands on its own. */
export function startLiquidGlass(): boolean {
  if (renderer) return true;
  renderer = createGlassRenderer({ lost: putAway, ready: request });
  if (!renderer) return false;
  bind();
  collect();
  return true;
}
