import type { AtlasElements, AtlasRenderer } from "@bradenm/book-atlas/atlas-renderer";
import {
  atlasTableLayout,
  atlasResultsLayout,
  atlasFittedView,
  atlasClampCamera,
  atlasZoomAt,
  ATLAS_PADDING,
  type AtlasCamera,
  type AtlasView,
} from "@bradenm/bookshelf/atlas-camera";
import { ATLAS, atlasCoverSource, atlasFixed, type AtlasBook } from "@bradenm/bookshelf/atlas-layout";
import { parseAtlasPayload } from "@bradenm/bookshelf/atlas-payload";
import { raisedBounds } from "@bradenm/bookshelf/atlas-raise";
import { atlasTransition } from "@bradenm/bookshelf/atlas-transition";
import type { BookDetails } from "@bradenm/bookshelf/book-details";
import { drawBookTooltip, placeBookTooltip } from "@bradenm/bookshelf/book-tooltip";
import { askBookshelf } from "@bradenm/bookshelf/bookshelf-ask";
import { formatBookshelfResultsCount, normalizeNeedle, type BookshelfPayload } from "@bradenm/bookshelf/bookshelf-data";
import { detach } from "@bradenm/browser-kit/detach";
import {
  readAllowsWarmup,
  readEnhancementTier,
  reportWebGLFailure,
  watchEnhancementPolicy,
} from "@bradenm/browser-kit/enhancement-policy";

import { fitBookDetails, loadBookDetails, paintBookDetails } from "./book-details";
import { dismissCaption } from "./caption-exit";
import { connectShelfSearch, shelfRecord } from "./shelf-search";
import { liftCover } from "./standing-cover";

interface BookCard {
  card: HTMLElement;
  button: HTMLButtonElement;
  book: AtlasBook;
  text: string;
  details: BookshelfPayload["books"][number]["details"];
}

/** Time constants in milliseconds: how firmly the table catches a wheel, and how soon it stops. */
const CATCH_UP = 42;
const COAST = 170;
/** Below this speed, in pixels per millisecond, a released drag simply stops. */
const COAST_FLOOR = 0.02;
/** How long a flat cover can wait for its book before the reader has taken it in, in milliseconds. */
const COVER_PRESENTED = 120;
/** A touch this short and this still is a tap, in milliseconds and pixels. */
const TAP = { time: 300, travel: 8 };

const loadRenderer = () => import("@bradenm/book-atlas/atlas-renderer");

function onScreen(rect?: DOMRect) {
  return !!rect && rect.bottom > 0 && rect.top < innerHeight;
}

/** Whether a shelf is showing the picture of a standing book, not the flat cover older browsers get. */
function isStanding(source: string) {
  return source.endsWith(".avif");
}

function motion() {
  return readEnhancementTier() !== "static";
}

export function mountBookshelf(root: HTMLElement) {
  if (root.dataset["bookshelfInitialized"] === "true") return;
  const payload = parseAtlasPayload(root.querySelector("[data-bookshelf-payload]")?.textContent ?? "");
  const atlas = root.querySelector<HTMLElement>("[data-atlas]");
  const stage = root.querySelector<HTMLElement>("[data-atlas-stage]");
  const scroll = root.querySelector<HTMLElement>("[data-atlas-scroll]");
  const canvas = root.querySelector<HTMLCanvasElement>("[data-atlas-canvas]");
  const frozen = root.querySelector<HTMLCanvasElement>("[data-atlas-frozen]");
  const dialog = root.querySelector<HTMLDialogElement>("[data-book-inspector]");
  const inspectorCanvas = root.querySelector<HTMLElement>("[data-inspector-canvas]");
  const anchor = root.querySelector<HTMLElement>("[data-inspect-anchor]");
  if (!payload || !atlas || !stage || !scroll || !canvas || !frozen || !dialog || !inspectorCanvas || !anchor) return;
  const elements: AtlasElements = {
    atlas,
    stage,
    scroll,
    canvas,
    frozen,
    dialog,
    inspectorCanvas,
    anchor,
    sheet: atlas.dataset["atlasSheet"] ?? "",
    sheetCount: Number(atlas.dataset["atlasSheetCount"]),
  };
  const abort = new AbortController();
  const { signal } = abort;
  const input = document.getElementById(`${root.dataset["bookshelfInstance"]}-search`);
  const search = input instanceof HTMLInputElement ? input : null;
  const categoryClear = search
    ?.closest("[data-bookshelf-toolbar]")
    ?.querySelector<HTMLButtonElement>("[data-category-clear]");
  const categoryLabel = categoryClear?.querySelector<HTMLElement>("[data-category-label]");
  let category: string | null = null;
  const result = root.querySelector<HTMLElement>("[data-results-count]");
  const empty = root.querySelector<HTMLElement>("[data-empty-state]");
  const emptyQuery = root.querySelector<HTMLElement>("[data-empty-query]");
  const tooltip = root.querySelector<HTMLElement>("[data-atlas-tooltip]");
  const tooltipArrow = root.querySelector<SVGSVGElement>("[data-atlas-tooltip-arrow]");
  const veil = root.querySelector<HTMLElement>("[data-atlas-veil]");
  const print = root.querySelector<HTMLElement>("[data-atlas-print]");
  let tooltipAnimations: Animation[] = [];
  const track = root.querySelector<HTMLElement>("[data-book-grid]");
  const title = dialog.querySelector<HTMLElement>("[data-inspect-title]");
  const author = dialog.querySelector<HTMLElement>("[data-inspect-author]");
  const audiobook = dialog.querySelector<HTMLElement>("[data-inspect-audio]");
  const cover = dialog.querySelector<HTMLImageElement>("[data-inspect-cover]");
  const rotation = dialog.querySelector<HTMLElement>("[data-inspect-rotation]");
  const note = dialog.querySelector<HTMLElement>("[data-inspect-details]");
  cover?.addEventListener(
    "error",
    () => {
      const fallback = selected?.book.cover.candidates[0]?.src;
      if (fallback && cover.getAttribute("src") !== fallback) cover.src = fallback;
    },
    { signal },
  );
  const cards: BookCard[] = [];
  const bookById = new Map(payload.atlas.map((book) => [book.id, book]));
  const recordById = new Map(payload.books.map((book) => [book.id, book]));
  for (const card of root.querySelectorAll<HTMLElement>("[data-book-card]")) {
    const book = bookById.get(card.dataset["bookId"] ?? "");
    const button = card.querySelector<HTMLButtonElement>("[data-book-open]");
    if (book && button)
      cards.push({
        card,
        button,
        book,
        text: recordById.get(book.id)?.text ?? "",
        details: recordById.get(book.id)?.details,
      });
  }
  // Each card ships a native dialog for a page whose scripts never arrive. With the
  // inspector ready they are two thousand spare nodes in every style pass.
  for (const { card, button } of cards) {
    button.removeAttribute("popovertarget");
    card.querySelector("[popover]")?.remove();
  }
  // A browser too old for the shelf's pictures gets the flat covers. Offering both in the page would
  // cost every phone another element a book. Only the first is asked: a lazy one may not have loaded.
  const sample = cards[0]?.button.querySelector("img");
  sample?.decode().catch(() => {
    if (disposed || !sample.complete || sample.naturalWidth > 0) return;
    for (const { button, book } of cards) {
      const picture = button.querySelector("img");
      if (picture) picture.src = atlasCoverSource(book.cover, 256);
    }
  });
  const shelf = cards.map(({ card, book, text, details }) => shelfRecord(card, book, text, details));
  const shelfSearch = search
    ? connectShelfSearch(search, shelf, signal, { changed: scheduleSearch, enter: enterResults })
    : null;
  let scatter: ReturnType<typeof atlasTableLayout> | undefined;
  /** Packing the table is the slowest thing the shelf does to start, and a phone's grid never needs it. */
  const tableLayout = () => (scatter ??= atlasTableLayout(cards.map((entry) => entry.book)));
  let visible = cards;
  let renderer: AtlasRenderer | null = null;
  let rendererRequested = false;
  let loading: Promise<void> | null = null;
  let generation = 0;
  let selected: BookCard | null = null;
  let inspectionChangedLayout = false;
  /** What the open book's back cover says. */
  let blurb: Pick<BookDetails, "description" | "publisher" | "categories"> = {};
  /** When the open book's flat cover came into view; zero until it has. */
  let coverShownAt = 0;
  let preparedCover: HTMLImageElement | null = null;
  /** On a phone, the picture of the open book that was carried off the shelf. */
  let standing: ReturnType<typeof liftCover> | null = null;
  let closing = false;
  let captionExit: ReturnType<typeof dismissCaption> | null = null;
  let searchFrame = 0;
  let disposed = false;
  let failed = false;
  let pointer: { x: number; y: number; camera: AtlasCamera; id: number; moved: boolean } | null = null;
  let suppressClick = false;
  let restoringFocus = false;
  let hovered: BookCard | null = null;
  let dismissedTooltip: BookCard | null = null;
  let rotatePointer: { x: number; y: number; id: number; at: number; travel: number } | null = null;
  /** Let go of the open book, wherever the pointer went. */
  const releaseBook = () => {
    if (!rotatePointer) return;
    rotatePointer = null;
    rotation?.removeAttribute("data-held");
    renderer?.release();
  };
  let camera: AtlasCamera = { zoom: 1, x: 0, y: 0 };
  let cameraFrame = 0;
  let cameraTarget: AtlasCamera | null = null;
  let cameraTime = 0;
  let velocity = { x: 0, y: 0, at: 0 };
  const desktop = matchMedia("(min-width: 761px)");
  let layout: AtlasView["layout"] = desktop.matches ? tableLayout() : { width: 1, height: 1, positions: [] };
  let view = atlasFittedView(layout, stage.clientWidth, Math.max(1, stage.clientHeight), camera);
  const forcedColors = matchMedia("(forced-colors: active)");
  let wasDesktop = desktop.matches;
  let searchKey: string | null = null;
  let arranged = false;
  let columns = 1;
  let arrangementFrame = 0;
  let arrangementTarget: AtlasView | null = null;
  let resumeArrangement = false;
  let gridAnimations: Animation[] = [];

  function paintPositions() {
    if (!desktop.matches) {
      track?.style.removeProperty("--atlas-unit");
      return;
    }
    track?.style.setProperty("--atlas-unit", `${view.unit}px`);
    const projection = Math.sin(ATLAS.pitch);
    for (const [index, entry] of visible.entries()) {
      const position = view.layout.positions[index];
      if (!position) continue;
      const x = position.x * view.unit;
      const y = (ATLAS.insetY + position.z * projection) * view.unit;
      // Rounded like the printed table, so a repaint of the resting view lands on the same pixels.
      entry.card.style.setProperty(
        "--book-x",
        String(atlasFixed((x - ATLAS_PADDING) / Math.max(1, view.width - ATLAS_PADDING * 2))),
      );
      entry.card.style.setProperty(
        "--book-y",
        String(atlasFixed((y - ATLAS_PADDING) / Math.max(1, view.height - ATLAS_PADDING * 2))),
      );
      entry.card.style.setProperty("--book-footprint-width", String(atlasFixed(position.width)));
      entry.card.style.setProperty("--book-footprint-height", String(atlasFixed(position.length * projection)));
      // Undo the baked cover's table rotation in the same oblique projection as the live model.
      const angle = entry.book.profile.rotation - (position.rotation ?? entry.book.profile.rotation);
      const scale = position.scale ?? 1;
      const cosine = Math.cos(angle) * scale;
      const sine = Math.sin(angle) * scale;
      entry.card.style.setProperty(
        "--book-preview-transform",
        `matrix(${cosine},${sine * projection},${-sine / projection},${cosine},0,0)`,
      );
    }
  }
  function stopArrangement(finish = true) {
    cancelAnimationFrame(arrangementFrame);
    arrangementFrame = 0;
    delete elements.atlas.dataset["atlasArranging"];
    if (finish && arrangementTarget) {
      view = arrangementTarget;
      camera = view.camera;
      paintPositions();
      paintCamera();
    }
    arrangementTarget = null;
    for (const animation of gridAnimations) animation.cancel();
    gridAnimations = [];
  }
  function animateArrangement(before: AtlasView, books: AtlasBook[]) {
    if (!desktop.matches || !motion() || !active() || !visible.length) return;
    const target = view;
    const tween = atlasTransition(
      before,
      books,
      target,
      visible.map((entry) => entry.book),
    );
    arrangementTarget = target;
    elements.atlas.dataset["atlasArranging"] = "true";
    const start = performance.now();
    const frame = (time: number) => {
      const progress = Math.min(1, (time - start) / 620);
      view = tween(progress);
      camera = view.camera;
      paintPositions();
      paintCamera();
      renderer?.flush(time);
      if (progress < 1) arrangementFrame = requestAnimationFrame(frame);
      else {
        arrangementFrame = 0;
        arrangementTarget = null;
        delete elements.atlas.dataset["atlasArranging"];
        const focused = visible.find((entry) => entry.button === document.activeElement);
        if (focused) showTooltip(focused);
      }
    };
    frame(start);
  }

  function paintCamera() {
    view = { ...view, camera };
    // Written straight to the transform: an inherited property would restyle every book.
    if (track)
      track.style.transform = desktop.matches ? `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` : "";
    elements.atlas.toggleAttribute("data-atlas-close", camera.zoom > 1.01);
    elements.atlas.dataset["atlasZoom"] = camera.zoom.toFixed(4);
    elements.atlas.dataset["atlasPanX"] = camera.x.toFixed(2);
    elements.atlas.dataset["atlasPanY"] = camera.y.toFixed(2);
    renderer?.setView(view);
  }
  function engageAtlas() {
    // Keep the printed frame unchanged while an intended interaction prepares 3D.
    // Reveal live materials for navigation and pickup, never for a passing hover.
    elements.atlas.dataset["atlasEngaged"] = "true";
    requestRenderer();
  }
  /** Leave the table exactly where it is, dropping any catch-up or coasting. */
  function haltCamera() {
    cancelAnimationFrame(cameraFrame);
    cameraFrame = 0;
    cameraTarget = null;
    velocity = { x: 0, y: 0, at: 0 };
  }
  function stepCamera(time: number) {
    // The first frame has no predecessor; a stalled one must not lurch.
    const elapsed = cameraTime ? Math.min(40, time - cameraTime) : 16;
    cameraTime = time;
    cameraFrame = 0;
    if (cameraTarget) {
      // One rate for zoom and pan keeps the point under the cursor still.
      const step = 1 - Math.exp(-elapsed / CATCH_UP);
      const target = cameraTarget;
      camera = {
        zoom: camera.zoom + (target.zoom - camera.zoom) * step,
        x: camera.x + (target.x - camera.x) * step,
        y: camera.y + (target.y - camera.y) * step,
      };
      const settled =
        Math.abs(target.zoom - camera.zoom) * view.width < 0.4 &&
        Math.hypot(target.x - camera.x, target.y - camera.y) < 0.4;
      if (settled) {
        camera = target;
        cameraTarget = null;
      } else cameraFrame = requestAnimationFrame(stepCamera);
    } else if (!pointer && Math.hypot(velocity.x, velocity.y) > COAST_FLOOR) {
      const next = atlasClampCamera(
        {
          ...camera,
          x: camera.x + velocity.x * elapsed,
          y: camera.y + velocity.y * elapsed,
        },
        view.width,
        view.height,
      );
      const drag = Math.exp(-elapsed / COAST);
      // The edge of the table is a hard stop on whichever axis meets it.
      velocity.x = next.x === camera.x ? 0 : velocity.x * drag;
      velocity.y = next.y === camera.y ? 0 : velocity.y * drag;
      camera = next;
      cameraFrame = requestAnimationFrame(stepCamera);
    }
    paintCamera();
    renderer?.flush(time);
  }
  function scheduleCamera() {
    if (cameraFrame) return;
    cameraTime = 0;
    cameraFrame = requestAnimationFrame(stepCamera);
  }
  function setCamera(next: AtlasCamera, immediate = false) {
    if (immediate) haltCamera();
    cameraTarget = null;
    camera = atlasClampCamera(next, view.width, view.height);
    if (immediate) paintCamera();
    else scheduleCamera();
  }
  /** Catch the table up to a wheel or key step instead of jumping there. */
  function glideCamera(next: AtlasCamera) {
    if (!motion()) {
      setCamera(next);
      return;
    }
    velocity = { x: 0, y: 0, at: 0 };
    cameraTarget = atlasClampCamera(next, view.width, view.height);
    scheduleCamera();
  }
  function zoomAt(factor: number, x = view.width / 2, y = view.height / 2) {
    hideTooltip();
    stopArrangement();
    const from = cameraTarget ?? camera;
    glideCamera(atlasZoomAt(from, from.zoom * factor, x, y, view.width, view.height));
  }
  function resetCamera() {
    hideTooltip();
    stopArrangement();
    setCamera({ zoom: 1, x: 0, y: 0 }, true);
  }
  /** Found books are laid out for the table they are on; the scatter only ever stretches to it. */
  function arrangeResults(width: number, height: number) {
    const results = arranged
      ? atlasResultsLayout(
          visible.map((entry) => entry.book),
          width,
          height,
        )
      : null;
    layout = results?.layout ?? tableLayout();
    columns = results?.columns ?? 1;
    // A caption belongs under the answer to a search, not under a shelf waiting for one.
    const captionWidth = search?.value.trim() ? (results?.captionWidth ?? 0) : 0;
    elements.atlas.toggleAttribute("data-atlas-captioned", captionWidth > 0);
    track?.style.setProperty("--atlas-caption-width", `${captionWidth}px`);
  }
  function applyLayout() {
    stopArrangement(false);
    haltCamera();
    const before = view;
    if (desktop.matches) {
      const bounds = elements.stage.getBoundingClientRect();
      arrangeResults(bounds.width, bounds.height);
      view = atlasFittedView(layout, bounds.width, bounds.height, camera);
      if (before.width > 0 && before.height > 0)
        camera = atlasClampCamera(
          {
            ...camera,
            x: (camera.x * view.width) / before.width,
            y: (camera.y * view.height) / before.height,
          },
          view.width,
          view.height,
        );
      paintPositions();
      paintCamera();
    } else {
      paintPositions();
      paintCamera();
    }
    elements.atlas.dataset["atlasMode"] = desktop.matches ? "table" : "grid";
    elements.scroll.setAttribute(
      "aria-label",
      desktop.matches ? "Bookshelf, scroll to zoom and drag to move" : "Bookshelf",
    );
  }
  function hideTooltip() {
    for (const animation of tooltipAnimations) animation.cancel();
    tooltipAnimations = [];
    hovered?.card.removeAttribute("data-hovered");
    hovered?.button.removeAttribute("aria-describedby");
    hovered = null;
    if (tooltip) tooltip.hidden = true;
    tooltipArrow?.setAttribute("hidden", "");
    veil?.removeAttribute("data-drawn");
    if (print) print.hidden = true;
    renderer?.raise(null);
  }
  /**
   * Pick a book up off the shelf. Its printed cover stands in, lying where it was,
   * until the live one is ready or when there is no live one.
   */
  function raiseBook(entry: BookCard) {
    const preview = entry.button.querySelector(".atlas-book__preview");
    if (print && preview) {
      const table = elements.stage.getBoundingClientRect();
      const bounds = entry.button.getBoundingClientRect();
      const { backgroundPosition } = getComputedStyle(preview);
      const size = ATLAS.sprite * view.unit * camera.zoom;
      Object.assign(print.style, {
        left: `${bounds.x - table.x + bounds.width / 2 - size / 2}px`,
        top: `${bounds.y - table.y + bounds.height / 2 - size / 2}px`,
        width: `${size}px`,
        height: `${size}px`,
        backgroundPosition,
        transform: entry.card.style.getPropertyValue("--book-preview-transform"),
      });
      print.hidden = false;
    }
    renderer?.raise(entry.book.id);
  }
  /** Place the label, draw its stroke and return how far the pen travels. */
  function positionTooltip(entry: BookCard): number {
    if (!tooltip || tooltip.hidden) return 0;
    const table = elements.stage.getBoundingClientRect();
    const onTable = (element: Element) => {
      const bounds = element.getBoundingClientRect();
      return { x: bounds.x - table.x, y: bounds.y - table.y, width: bounds.width, height: bounds.height };
    };
    const lying = onTable(entry.button);
    const book = raisedBounds(
      { x: lying.x + lying.width / 2, y: lying.y + lying.height / 2 },
      entry.book.profile,
      view.unit * camera.zoom,
    );
    const size = { width: tooltip.offsetWidth, height: tooltip.offsetHeight };
    const neighbours = visible.flatMap((other) => (other === entry ? [] : [onTable(other.button)]));
    const label = { ...placeBookTooltip(book, size, table, neighbours), ...size };
    tooltip.style.left = `${label.x}px`;
    tooltip.style.top = `${label.y}px`;
    const name = tooltip.querySelector<HTMLElement>("[data-tooltip-title]");
    if (!tooltipArrow || !name) return 0;
    const words = document.createRange();
    words.selectNodeContents(name);
    const left = tooltip.getBoundingClientRect().x;
    const width = Math.max(0, ...Array.from(words.getClientRects(), (line) => line.right - left));
    const stroke = drawBookTooltip(
      book,
      label,
      { width, y: name.offsetTop + name.offsetHeight - 5 },
      table,
      entry.book.id,
    );
    const mask = tooltipArrow.querySelector("mask");
    mask?.setAttribute("width", String(table.width));
    mask?.setAttribute("height", String(table.height));
    for (const [part, path] of [
      ["line", stroke.line],
      ["halo", stroke.line],
      ["ink", stroke.ink],
      ["head", stroke.head],
    ])
      tooltipArrow.querySelector(`[data-tooltip-arrow-${part}]`)?.setAttribute("d", path ?? "");
    return stroke.length;
  }
  function showTooltip(entry: BookCard) {
    if (!desktop.matches || selected || pointer || restoringFocus || arrangementTarget || entry === dismissedTooltip)
      return;
    const changed = hovered !== entry;
    if (changed) hideTooltip();
    hovered = entry;
    entry.card.dataset["hovered"] = "true";
    prepareInspection(entry);
    raiseBook(entry);
    // A captioned book already says what it is.
    if (!tooltip || elements.atlas.hasAttribute("data-atlas-captioned")) return;
    const fields = ["[data-tooltip-title]", "[data-tooltip-author]", "[data-tooltip-date]", "[data-tooltip-pages]"];
    const values = [
      entry.book.title,
      entry.book.author,
      entry.details?.firstPublished,
      entry.details?.pages ? `${entry.details.pages} pages` : undefined,
    ];
    for (const [index, selector] of fields.entries()) {
      const element = tooltip.querySelector(selector);
      if (element instanceof HTMLElement) {
        element.textContent = values[index] ?? "";
        element.hidden = !values[index];
      }
    }
    writeInInk(elements.stage, entry);
    entry.button.setAttribute("aria-describedby", tooltip.id);
    tooltip.toggleAttribute("data-long", entry.book.title.length > 44);
    tooltip.hidden = false;
    if (veil) veil.dataset["drawn"] = "true";
    const travel = positionTooltip(entry);
    tooltipArrow?.removeAttribute("hidden");
    if (changed && motion() && tooltipArrow) {
      // A longer line takes longer to draw, but never keeps anyone waiting.
      const drawn = Math.min(620, 240 + travel);
      const line = tooltipArrow.querySelector("[data-tooltip-arrow-line]");
      const head = tooltipArrow.querySelector("[data-tooltip-arrow-head]");
      if (line && head)
        tooltipAnimations = [
          tooltip.animate(
            [
              { opacity: 0, transform: "translateY(3px)" },
              { opacity: 1, transform: "none" },
            ],
            { duration: 220, easing: "ease-out" },
          ),
          line.animate(
            [
              { strokeDasharray: "1", strokeDashoffset: 1 },
              { strokeDasharray: "1", strokeDashoffset: 0 },
            ],
            { duration: drawn, easing: "cubic-bezier(0.3, 0, 0.15, 1)" },
          ),
          head.animate([{ opacity: 0 }, { opacity: 1 }], { delay: drawn * 0.8, duration: 90, fill: "backwards" }),
        ];
    }
  }
  function currentRoom() {
    return root.closest<HTMLElement>("[data-about-rooms]");
  }
  function active() {
    const room = currentRoom();
    return (
      !disposed &&
      !document.hidden &&
      root.isConnected &&
      room?.dataset["room"] === "bookshelf" &&
      !room.dataset["scrub"]
    );
  }
  function keepVisible(entry: BookCard) {
    if (!desktop.matches) {
      entry.button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      return;
    }
    const bounds = entry.button.getBoundingClientRect();
    const table = elements.stage.getBoundingClientRect();
    let x = camera.x;
    let y = camera.y;
    if (bounds.left < table.left + 8 || bounds.right > table.right - 8)
      x += table.x + table.width / 2 - bounds.x - bounds.width / 2;
    if (bounds.top < table.top + 8 || bounds.bottom > table.bottom - 8)
      y += table.y + table.height / 2 - bounds.y - bounds.height / 2;
    if (x !== camera.x || y !== camera.y) setCamera({ ...camera, x, y }, true);
  }
  function stopRenderer() {
    generation++;
    renderer?.dispose();
    renderer = null;
    delete elements.atlas.dataset["atlasReady"];
    delete elements.dialog.dataset["inspectorReady"];
  }
  /** The picture off the shelf only ever stands in for a live book. Without one, show the full cover. */
  function layCoverFlat() {
    if (!selected || !standing || !cover) return;
    standing.clear();
    standing = null;
    delete elements.dialog.dataset["standing"];
    cover.src = selected.book.cover.src;
  }
  function rendererFailed() {
    failed = true;
    stopRenderer();
    if (!closing) layCoverFlat();
    elements.atlas.dataset["atlasUnavailable"] = "true";
    reportWebGLFailure();
  }
  function requestRenderer() {
    if (!active()) return;
    rendererRequested = true;
    // A phone's shelf is a set of pictures. It only fetches what an open book will be drawn with.
    if (!desktop.matches && readAllowsWarmup()) void loadRenderer().catch(() => undefined);
    detach(ensureRenderer());
  }
  function requestRendererFromPointerMove() {
    if (!active()) return;
    requestRenderer();
    elements.stage.removeEventListener("pointermove", requestRendererFromPointerMove);
  }
  async function ensureRenderer() {
    if (
      renderer ||
      loading ||
      failed ||
      !active() ||
      !(selected || (rendererRequested && desktop.matches)) ||
      !motion() ||
      forcedColors.matches
    )
      return;
    const request = ++generation;
    loading = (async () => {
      try {
        const { AtlasRenderer: Renderer } = await loadRenderer();
        if (request !== generation || !active() || !motion()) return;
        // Setting up would hold up a book already on its way back to a phone's shelf.
        if (!desktop.matches && (closing || !selected)) return;
        renderer = new Renderer(
          elements,
          visible.map((entry) => entry.book),
          view,
          readEnhancementTier() === "light",
          rendererFailed,
          !desktop.matches,
        );
        paintCategory();
        if (hovered) renderer.raise(hovered.book.id);
        if (selected) renderer.describe(selected.book.id, blurb);
        if (selected && !closing && elements.dialog.open) await presentBook(renderer, selected);
      } catch (error) {
        console.warn("The book atlas will use its printed view.", error);
        rendererFailed();
      } finally {
        loading = null;
        if (request !== generation && active() && motion() && !failed) detach(ensureRenderer());
      }
    })();
    await loading;
  }
  function presentBook(live: AtlasRenderer, { book, button }: BookCard) {
    return desktop.matches
      ? live.inspect(book.id, button.getBoundingClientRect(), coverShown)
      : live.present(book.id, standing?.arrived ?? Promise.resolve());
  }
  /** What is written about a book is written in the colour of its cover. */
  function writeInInk(surface: HTMLElement, entry: BookCard) {
    surface.style.setProperty("--book-ink", entry.card.style.getPropertyValue("--book-ink"));
  }
  const coverShown = () => coverShownAt > 0 && performance.now() - coverShownAt > COVER_PRESENTED;
  /** Bring in what opening a book will show, while the reader is still deciding to. */
  function prepareInspection(entry: BookCard) {
    if (preparedCover?.dataset["book"] === entry.book.id) return;
    preparedCover = new Image();
    preparedCover.dataset["book"] = entry.book.id;
    preparedCover.src = entry.book.cover.src;
  }
  function openBook(entry: BookCard) {
    if (selected || closing) return;
    haltCamera();
    paintCamera();
    engageAtlas();
    resumeArrangement = arrangementTarget !== null;
    stopArrangement(false);
    hideTooltip();
    selected = entry;
    prepareInspection(entry);
    inspectionChangedLayout = false;
    blurb = { categories: entry.details?.categories };
    paintBookDetails(elements.dialog, {
      title: entry.book.title,
      author: entry.book.author,
      sources: [],
      ...entry.details,
    });
    detach(
      loadBookDetails().then((records) => {
        if (selected !== entry || closing || disposed) return undefined;
        const details = records.find(
          (record) => record.title === entry.book.title && record.author === entry.book.author,
        );
        if (details) {
          paintBookDetails(elements.dialog, details);
          blurb = details;
          renderer?.describe(entry.book.id, details);
        }
        renderer?.refreshInspection();
        return undefined;
      }),
    );
    delete elements.dialog.dataset["closing"];
    writeInInk(elements.dialog, entry);
    const slot = entry.button.querySelector<HTMLElement>(".atlas-book__mobile");
    const preview = slot?.querySelector("img");
    const cachedCover = !desktop.matches && !!preview?.complete && preview.naturalWidth > 0;
    const lifted = cachedCover && !failed && motion() && !forcedColors.matches && isStanding(preview.currentSrc);
    elements.dialog.toggleAttribute("data-standing", lifted);
    if (title) title.textContent = entry.book.title;
    if (author) author.textContent = entry.book.author;
    if (cover) {
      cover.src = cachedCover ? preview.currentSrc : entry.book.cover.src;
      cover.alt = entry.book.title;
      coverShownAt = 0;
      elements.dialog.dataset["coverPending"] = "true";
      void cover.decode().then(
        () => {
          if (selected !== entry) return undefined;
          coverShownAt = performance.now();
          delete elements.dialog.dataset["coverPending"];
          return undefined;
        },
        () => undefined,
      );
      // Keep the decoded grid cover visible while a sharper image loads, without a second entrance.
      if (cachedCover && !lifted) {
        const image = new Image();
        image.src = entry.book.cover.src;
        void image.decode().then(
          () => {
            if (selected === entry && !closing && !disposed) cover.src = image.src;
            return undefined;
          },
          () => undefined,
        );
      }
    }
    if (audiobook) audiobook.hidden = !entry.book.formats.includes("Audiobook");
    elements.dialog.showModal();
    fitBookDetails(elements.dialog);
    elements.dialog.scrollTop = 0;
    if (lifted && slot && cover)
      standing = liftCover(
        { cover, canvas: elements.inspectorCanvas, anchor: elements.anchor },
        slot,
        entry.book.profile,
      );
    entry.card.dataset["picked"] = "true";
    renderer?.describe(entry.book.id, blurb);
    if (renderer) void presentBook(renderer, entry).catch(rendererFailed);
    else detach(ensureRenderer());
  }
  async function closeBook(animate = true) {
    if (!selected || (closing && animate)) return;
    closing = true;
    releaseBook();
    captionExit?.cancel();
    const effect = animate && motion() && note ? dismissCaption(note) : null;
    captionExit = effect;
    elements.dialog.dataset["closing"] = "true";
    const entry = selected;
    const moving = animate && motion();
    await Promise.all([renderer?.closeInspection(moving), standing?.putBack(moving), effect?.finished]);
    effect?.cancel();
    renderer?.settleInspection();
    if (captionExit === effect) captionExit = null;
    if (selected !== entry) return;
    elements.dialog.close();
    standing?.clear();
    standing = null;
    delete entry.card.dataset["picked"];
    selected = null;
    closing = false;
    if (active()) {
      restoringFocus = true;
      entry.button.focus({ preventScroll: true });
      // A fitted desktop book can move below the viewport when it becomes a mobile grid item.
      if (desktop.matches || inspectionChangedLayout) keepVisible(entry);
      restoringFocus = false;
    }
    if (resumeArrangement) {
      resumeArrangement = false;
      const before = view;
      applyLayout();
      animateArrangement(
        before,
        visible.map((card) => card.book),
      );
    }
    scheduleSearch();
  }
  function applySearch() {
    cancelAnimationFrame(searchFrame);
    searchFrame = 0;
    if (selected || pointer || disposed) return;
    const query = normalizeNeedle(search?.value ?? "");
    const nextArranged = !!query || !!shelfSearch?.engaged();
    const nextKey = `${nextArranged}:${query}`;
    if (searchKey === nextKey) return;
    const initialized = searchKey !== null;
    const queryChanged = initialized && searchKey?.slice(searchKey.indexOf(":") + 1) !== query;
    if (initialized) engageAtlas();
    searchKey = nextKey;
    arranged = nextArranged;
    const before = { ...view, camera };
    const beforeBooks = visible.map((entry) => entry.book);
    const gridOrigins =
      !desktop.matches && motion()
        ? new Map(visible.map((entry) => [entry.book.id, entry.card.getBoundingClientRect()]))
        : null;
    stopArrangement(false);
    haltCamera();
    const answer = askBookshelf(shelf, query);
    const { indexes } = answer;
    const matches = new Set(indexes);
    visible = indexes.flatMap((index) => cards[index] ?? []);
    for (const [index, entry] of cards.entries()) entry.card.hidden = !matches.has(index);
    // DOM order, keyboard navigation and rendering all use the matcher's relevance order.
    const ordered = [...visible, ...cards.filter((entry) => entry.card.hidden)];
    if (ordered.some((entry, index) => track?.children[index] !== entry.card))
      track?.append(...ordered.map((entry) => entry.card));
    const books = visible.map((entry) => entry.book);
    hideTooltip();
    elements.atlas.dataset["atlasArrangement"] = arranged ? "rows" : "scattered";
    camera = { zoom: 1, x: 0, y: 0 };
    if (empty) empty.hidden = visible.length !== 0;
    root.dataset["empty"] = String(visible.length === 0);
    if (emptyQuery && !visible.length) emptyQuery.textContent = search?.value.trim() ?? "";
    shelfSearch?.answer(
      answer,
      cards.map((entry) => entry.card),
    );
    renderer?.setBooks(books, initialized && desktop.matches && motion() && active());
    paintCategory();
    applyLayout();
    // Best matches come first, so a new search starts at the top of the grid.
    if (queryChanged && !desktop.matches && active()) window.scrollTo({ top: 0, behavior: "instant" });
    if (initialized) animateArrangement(before, beforeBooks);
    if (gridOrigins && initialized && active()) {
      const destinations = visible.map((entry) => entry.card.getBoundingClientRect());
      gridAnimations = visible.flatMap((entry, index) => {
        const origin = gridOrigins.get(entry.book.id);
        const destination = destinations[index];
        const x = origin && destination ? origin.x - destination.x : 0;
        const y = origin && destination ? origin.y - destination.y : 0;
        // Only move what can be seen moving.
        if ((origin && !x && !y) || (!onScreen(origin) && !onScreen(destination))) return [];
        return entry.card.animate(
          [
            { transform: `translate(${x}px, ${y}px)${origin ? "" : " scale(0.86)"}`, opacity: origin ? 1 : 0 },
            { transform: "none", opacity: 1 },
          ],
          {
            duration: 320,
            delay: Math.min(120, index * 9),
            fill: "backwards",
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
        );
      });
    }
  }
  /** Go from the words to the books. A lone answer is simply picked up. */
  function enterResults(pick: boolean) {
    if (!desktop.matches || selected) return;
    applySearch();
    const [first] = visible;
    if (!first) return;
    if (pick && visible.length === 1) openBook(first);
    else first.button.focus({ preventScroll: true });
  }
  function scheduleSearch() {
    if (!searchFrame) searchFrame = requestAnimationFrame(applySearch);
  }

  function paintCategory() {
    const selectedCategory = category;
    const matches = selectedCategory
      ? new Set(
          cards.flatMap((entry) => (entry.details?.categories?.includes(selectedCategory) ? [entry.book.id] : [])),
        )
      : null;
    for (const entry of cards)
      entry.card.toggleAttribute("data-category-muted", !!matches && !matches.has(entry.book.id));
    renderer?.setCategoryMatches(matches);
    if (categoryClear) {
      categoryClear.hidden = !category;
      categoryClear.setAttribute("aria-label", `Clear ${category ?? "category"} filter`);
    }
    if (categoryLabel) categoryLabel.textContent = category ?? "";
    if (category) elements.atlas.dataset["atlasCategory"] = category;
    else delete elements.atlas.dataset["atlasCategory"];
    if (result) {
      const count = visible.filter((entry) => !matches || matches.has(entry.book.id)).length;
      result.textContent = `${formatBookshelfResultsCount(count, cards.length, !!category || !!search?.value)}${category ? ` in ${category}` : ""}`;
    }
  }

  categoryClear?.addEventListener(
    "click",
    () => {
      category = null;
      paintCategory();
      search?.focus({ preventScroll: true });
    },
    { signal },
  );
  dialog.addEventListener(
    "click",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-book-category]") : null;
      if (!button?.dataset["bookCategory"] || closing) return;
      const label = button.dataset["bookCategory"];
      detach(
        closeBook().then(() => {
          if (!active()) return undefined;
          category = label;
          paintCategory();
          categoryClear?.focus({ preventScroll: true });
          return undefined;
        }),
      );
    },
    { signal },
  );

  search?.addEventListener("input", scheduleSearch, { signal });
  search?.addEventListener("search", scheduleSearch, { signal });
  search?.addEventListener("focus", requestRenderer, { signal });
  stage.addEventListener("pointerenter", requestRenderer, { signal });
  stage.addEventListener("pointermove", requestRendererFromPointerMove, { signal });
  stage.addEventListener("focusin", requestRenderer, { signal });
  // A press is a head start on the note's words. Passing over the table is not.
  stage.addEventListener(
    "pointerdown",
    () => {
      detach(loadBookDetails());
    },
    { once: true, signal },
  );
  // On a phone the finger landing is the first sign that a book is wanted.
  stage.addEventListener(
    "pointerdown",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-book-open]") : null;
      const entry = button && visible.find((candidate) => candidate.button === button);
      if (entry) prepareInspection(entry);
    },
    { signal, passive: true },
  );
  root.querySelector("[data-empty-reset]")?.addEventListener(
    "click",
    () => {
      if (search) {
        search.value = "";
        search.focus();
        applySearch();
      }
    },
    { signal },
  );
  scroll.addEventListener(
    "wheel",
    (event) => {
      if (!desktop.matches || selected || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      engageAtlas();
      hideTooltip();
      const multiplier = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? view.height : 1;
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        stopArrangement();
        const from = cameraTarget ?? camera;
        glideCamera({
          ...from,
          x: from.x - (event.deltaX || event.deltaY) * multiplier,
          y: from.y - (event.shiftKey ? 0 : event.deltaY * multiplier),
        });
      } else {
        const bounds = elements.stage.getBoundingClientRect();
        zoomAt(Math.exp(-event.deltaY * multiplier * 0.002), event.clientX - bounds.left, event.clientY - bounds.top);
      }
    },
    { passive: false, signal },
  );
  scroll.addEventListener(
    "pointerdown",
    (event) => {
      if (!desktop.matches || selected || event.button !== 0) return;
      engageAtlas();
      suppressClick = false;
      // A hand on the table stops it dead.
      haltCamera();
      pointer = {
        x: event.clientX,
        y: event.clientY,
        camera: { ...camera },
        id: event.pointerId,
        moved: false,
      };
    },
    { signal },
  );
  scroll.addEventListener(
    "pointermove",
    (event) => {
      if (desktop.matches && !selected && event.pointerType !== "touch") {
        if (!pointer && event.target instanceof Element) {
          const button = event.target.closest("[data-book-open]");
          const entry = visible.find((candidate) => candidate.button === button);
          if (entry && entry !== hovered) showTooltip(entry);
        }
      }
      if (!pointer || pointer.id !== event.pointerId) return;
      const x = event.clientX - pointer.x;
      const y = event.clientY - pointer.y;
      if (!pointer.moved && Math.hypot(x, y) <= 6) return;
      if (!pointer.moved) stopArrangement();
      pointer.moved = true;
      suppressClick = true;
      elements.scroll.setPointerCapture(event.pointerId);
      elements.scroll.dataset["dragging"] = "true";
      hideTooltip();
      const now = event.timeStamp;
      const previous = camera;
      setCamera({ ...pointer.camera, x: pointer.camera.x + x, y: pointer.camera.y + y });
      const elapsed = Math.max(1, now - velocity.at);
      // Weigh recent movement most, so a flick is read from its last few samples.
      const weight = velocity.at ? 1 - Math.exp(-elapsed / 30) : 0;
      velocity = {
        x: velocity.x + ((camera.x - previous.x) / elapsed - velocity.x) * weight,
        y: velocity.y + ((camera.y - previous.y) / elapsed - velocity.y) * weight,
        at: now,
      };
    },
    { signal },
  );
  const endDrag = (event: PointerEvent) => {
    // Holding still before letting go places the table; only a flick coasts.
    const flicked = pointer?.moved && motion() && event.timeStamp - velocity.at < 60;
    if (pointer && !flicked) velocity = { x: 0, y: 0, at: 0 };
    pointer = null;
    if (flicked) scheduleCamera();
    delete elements.scroll.dataset["dragging"];
    scheduleSearch();
  };
  window.addEventListener("pointerup", endDrag, { signal });
  scroll.addEventListener(
    "pointercancel",
    (event) => {
      endDrag(event);
      suppressClick = false;
    },
    { signal },
  );
  scroll.addEventListener("lostpointercapture", endDrag, { signal });
  scroll.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true, signal },
  );
  function bindCard(entry: (typeof cards)[number]) {
    entry.button.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        openBook(entry);
      },
      { signal },
    );
    entry.button.addEventListener(
      "pointerleave",
      () => {
        if (dismissedTooltip === entry) dismissedTooltip = null;
        if (hovered === entry) hideTooltip();
      },
      { signal },
    );
    entry.button.addEventListener(
      "focus",
      () => {
        if (restoringFocus) return;
        keepVisible(entry);
        showTooltip(entry);
      },
      { signal },
    );
    entry.button.addEventListener(
      "blur",
      () => {
        if (dismissedTooltip === entry) dismissedTooltip = null;
        if (hovered === entry) hideTooltip();
      },
      { signal },
    );
  }
  for (const entry of cards) bindCard(entry);
  scroll.addEventListener(
    "keydown",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (desktop.matches && ["+", "=", "-", "0"].includes(event.key)) {
        event.preventDefault();
        engageAtlas();
        if (event.key === "0") resetCamera();
        else zoomAt(event.key === "-" ? 1 / 1.4 : 1.4);
        return;
      }
      const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
      if (!keys.includes(event.key) || selected) return;
      event.preventDefault();
      const current = visible.findIndex((entry) => entry.button === document.activeElement);
      const step = desktop.matches
        ? columns
        : track
          ? getComputedStyle(track).gridTemplateColumns.split(" ").length
          : 1;
      const move =
        event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" ? -step : step;
      const index =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? visible.length - 1
            : Math.max(0, Math.min(visible.length - 1, current < 0 ? 0 : current + move));
      visible[index]?.button.focus({ preventScroll: true });
    },
    { signal },
  );
  dialog.addEventListener("scroll", () => renderer?.refreshInspection(), { passive: true, signal });
  dialog.addEventListener(
    "cancel",
    (event) => {
      event.preventDefault();
      detach(closeBook());
    },
    { signal },
  );
  dialog.addEventListener(
    "click",
    (event) => {
      if (event.target === elements.dialog) detach(closeBook());
    },
    { signal },
  );
  dialog.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || !(event.target instanceof Element) || !event.target.closest("[data-inspect-rotation]"))
        return;
      // A second finger must not take over from the first.
      if (rotatePointer || closing || !renderer?.grab()) return;
      event.target.closest<HTMLElement>("[data-inspect-rotation]")?.setPointerCapture(event.pointerId);
      rotation?.setAttribute("data-held", "");
      rotatePointer = { x: event.clientX, y: event.clientY, id: event.pointerId, at: event.timeStamp, travel: 0 };
    },
    { signal },
  );
  dialog.addEventListener(
    "pointermove",
    (event) => {
      if (!rotatePointer || rotatePointer.id !== event.pointerId) return;
      const x = event.clientX - rotatePointer.x;
      const y = event.clientY - rotatePointer.y;
      rotatePointer.travel += Math.hypot(x, y);
      renderer?.drag(x, y);
      rotatePointer.x = event.clientX;
      rotatePointer.y = event.clientY;
    },
    { signal },
  );
  const pointerReleased = (event: PointerEvent) => {
    if (rotatePointer?.id !== event.pointerId) return;
    const { at, travel } = rotatePointer;
    releaseBook();
    // A phone has little room beside the book to tap, so tapping the book itself puts it back too.
    const tapped = event.type === "pointerup" && event.timeStamp - at < TAP.time && travel < TAP.travel;
    if (tapped && !desktop.matches) detach(closeBook());
  };
  dialog.addEventListener("pointerup", pointerReleased, { signal });
  dialog.addEventListener("pointercancel", pointerReleased, { signal });
  dialog.addEventListener("lostpointercapture", pointerReleased, { signal });
  // Keys leave the book where they turn it. Moving on from it lets go.
  rotation?.addEventListener("blur", () => renderer?.resetRotation(), { signal });
  rotation?.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Home") {
        event.preventDefault();
        renderer?.resetRotation();
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      renderer?.rotate(
        event.key === "ArrowLeft" ? -0.1 : event.key === "ArrowRight" ? 0.1 : 0,
        event.key === "ArrowUp" ? -0.07 : event.key === "ArrowDown" ? 0.07 : 0,
      );
    },
    { signal },
  );
  canvas.addEventListener(
    "webglcontextlost",
    (event) => {
      event.preventDefault();
      // A phone takes back what nothing is using. The next book asks for it again.
      if (!desktop.matches && !selected) stopRenderer();
      else rendererFailed();
    },
    { signal },
  );
  function activity() {
    if (!active()) {
      stopArrangement();
      haltCamera();
      captionExit?.cancel();
    }
    renderer?.suspend(!active());
    if (active()) detach(ensureRenderer());
  }
  document.addEventListener("visibilitychange", activity, { signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && hovered && !dialog.open) {
        dismissedTooltip = hovered;
        hideTooltip();
      }
    },
    { signal },
  );
  document.addEventListener(
    "site:room-change",
    (event) => {
      // SAFETY: about-rooms owns this named event and always emits this detail.
      const change = event as CustomEvent<{ room: string; phase: string }>;
      if (change.detail.phase === "start") {
        renderer?.suspend(true);
        if (selected) detach(closeBook(false));
        hideTooltip();
        resetCamera();
      } else activity();
    },
    { signal },
  );
  const enhancementChanged = () => {
    captionExit?.cancel();
    stopArrangement();
    stopRenderer();
    if (!closing) layCoverFlat();
    resetCamera();
    if (active()) detach(ensureRenderer());
  };
  watchEnhancementPolicy(enhancementChanged, signal);
  forcedColors.addEventListener("change", enhancementChanged, { signal });
  const resize = new ResizeObserver(() => {
    if (closing) captionExit?.cancel();
    if (desktop.matches !== wasDesktop) {
      if (selected) inspectionChangedLayout = true;
      hideTooltip();
      camera = { zoom: 1, x: 0, y: 0 };
      stopRenderer();
      layCoverFlat();
      wasDesktop = desktop.matches;
    }
    applyLayout();
    if (selected && !closing) fitBookDetails(elements.dialog);
    if (selected) renderer?.resize(selected.button.getBoundingClientRect());
    if (active()) detach(ensureRenderer());
  });
  resize.observe(stage);
  // The live book follows the CSS composition when fonts or late details resize the note.
  const inspectionLayout = new ResizeObserver(() => {
    if (!closing) standing?.fit();
    renderer?.refreshInspection();
  });
  inspectionLayout.observe(elements.anchor);
  if (note) inspectionLayout.observe(note);
  const tooltipResize = new ResizeObserver(() => {
    if (hovered) positionTooltip(hovered);
  });
  if (tooltip) tooltipResize.observe(tooltip);
  window.addEventListener(
    "pagehide",
    (event) => {
      captionExit?.cancel();
      if (event.persisted) {
        renderer?.suspend(true);
        return;
      }
      disposed = true;
      stopArrangement(false);
      stopRenderer();
      abort.abort();
      resize.disconnect();
      inspectionLayout.disconnect();
      tooltipResize.disconnect();
      cancelAnimationFrame(searchFrame);
      haltCamera();
    },
    { signal },
  );
  window.addEventListener("pageshow", activity, { signal });
  root.dataset["bookshelfInitialized"] = "true";
  applySearch();
}
