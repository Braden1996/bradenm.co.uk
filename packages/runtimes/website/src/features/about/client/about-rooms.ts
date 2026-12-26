import { detach } from "@bradenm/browser-kit/detach";
import { readAllowsWarmup, readEnhancementTier, watchEnhancementPolicy } from "@bradenm/browser-kit/enhancement-policy";
import { scrollPageToTop } from "@bradenm/browser-kit/scroll-content";

import { initOverlayScrollbars } from "../../../components/client/overlay-scrollbar";
import { markMenuPath } from "../../../components/client/site-menu";
import { clearOfOpening, popoverAtRest } from "../../../components/popover-kit/popover-motion";
import { initScrollFades } from "../../../scripts/scroll-fade";
import { aboutRoomForPath, aboutRoomPaths, aboutRoomTitles, type AboutRoom, type RoomCarry } from "../lib/about-room";
import { firstCoversShown } from "./first-covers";
import { type Glide, glideRooms, paleRoom } from "./room-glide";
import { loadRoomRuntime, mountRoomRuntime } from "./room-runtime";

const STAGE = "[data-about-rooms]";
const MENU_LINK = "[data-site-menu-path]";
const DRAIN_MS = 420;
const FILL_MS = 320;
const LOAD_TIMEOUT_MS = 10000;
// A destination's first-paint artwork may hold the reveal this long at most;
// past it the room comes up and its pictures finish arriving in place.
const PAINT_WAIT_MS = 2500;
// A glide is over in a moment, and covers have a paper tone to stand on until they arrive.
const GLIDE_PAINT_WAIT_MS = 80;
// A phone's first tap is often on the other tab. Its document follows this room's own load at once;
// its pictures and scripts, which are most of the weight, leave the first load's budget alone.
const PLACE_DELAY_MS = 300;
const WARM_DELAY_MS = 4000;
// How far a finger may slide between landing on a tab and lifting off it.
const TAP_SLOP = 12;
// The click a tap leaves behind arrives within this long of it.
const CLICK_ECHO_MS = 700;
// Four rows of three fill a tall phone; the last row is a glimpse.
const PHONE_COVERS = 12;
// While the destination is still arriving, the room being left starts to give
// way at once and soaks toward a held point it never passes, so a slow load
// reads as the page beginning to turn rather than as a spinner. The scrub then
// carries on from wherever the wait left it. Leaving the letter, the ink lifts
// from the top of the sheet; leaving the shelf for a letter not yet on the
// page, the books only pale, because the letter cannot be scrubbed until it is
// there — its hold keeps it fully drained (the deepest band clears the sheet
// at 0.93), so it arrives as bare paper and is written back on from there.
const SOAK_MS = 240;
const SOAK_HOLD = { bookshelf: 0.3, letter: 0.94 } satisfies Record<AboutRoom, number>;
const drainEase = (t: number) => Math.pow(t, 0.62);
const fillEase = (t: number) => 1 - Math.pow(1 - t, 1.45);
const metadataSelectors = [
  'meta[name="description"]',
  'link[rel="canonical"]',
  'meta[property="og:title"]',
  'meta[property="og:description"]',
  'meta[property="og:url"]',
  'meta[name="twitter:title"]',
  'meta[name="twitter:description"]',
];

interface RoomDocument {
  element: HTMLElement;
  toolbar?: HTMLElement;
  metadata: Element[];
  title: string;
}
interface PendingRoom {
  controller: AbortController;
  promise: Promise<RoomDocument>;
}
interface RoomElements {
  letter: HTMLElement | null;
  shelf: HTMLElement | null;
}

const rooms = new Map<AboutRoom, RoomDocument>();
const pendingRooms = new Map<AboutRoom, PendingRoom>();
const stylesheetLoads = new Map<string, Promise<void>>();
const decodedImages = new Map<string, Promise<void>>();
// Rooms whose first pictures have already been decoded.
const painted = new WeakSet<HTMLElement>();
const phone = window.matchMedia("(max-width: 760px)");
let frame = 0;
let glide: Glide | undefined;
// The portrait's dots, while they cross over the rooms.
let carry: RoomCarry | undefined;
let endWait: (() => void) | undefined;
// Whether `frame` is a soak, which a newer request may take over, rather than a scrub.
let soaking = false;
let drain = 0;
let heading: AboutRoom = "letter";
let requestRevision = 0;
// The room last asked for, which `heading` only catches up with once it is on its way in.
let wanted: AboutRoom = "letter";
let statusTimer = 0;
let bound = false;

function stageElement() {
  return document.querySelector<HTMLElement>(STAGE);
}

/** The ink scrub is for machines with room to spare; everything else glides. */
function scrubs() {
  return readEnhancementTier() === "full" && CSS.supports("mask-composite", "intersect");
}

/**
 * Decode an image the way the CSS that paints it will fetch it. Mask images
 * are CORS requests while backgrounds and `<img>` are not, and the memory
 * cache keeps the two apart: warming a mask with a plain image fetched every
 * tile twice and left the letter without its mask — invisible — for the first
 * frames of the scrub.
 */
function decodeImage(source: string, cors = false) {
  const key = `${cors ? "cors " : ""}${source}`;
  const existing = decodedImages.get(key);
  if (existing) return existing;
  const image = new Image();
  if (cors) image.crossOrigin = "anonymous";
  image.src = source;
  let timer = 0;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      image.removeAttribute("src");
      reject(new Error("The room artwork could not load."));
    }, LOAD_TIMEOUT_MS);
  });
  const decoded = Promise.race([image.decode(), timeout]).finally(() => {
    window.clearTimeout(timer);
  });
  const loading = decoded.catch((error: unknown) => {
    decodedImages.delete(key);
    throw error;
  });
  decodedImages.set(key, loading);
  return loading;
}

async function prepareTransition(scope: HTMLElement) {
  if (!scrubs()) return;
  const letter = scope.matches("[data-room-transition-assets]")
    ? scope
    : scope.querySelector<HTMLElement>("[data-room-transition-assets]");
  const sources = letter?.dataset["roomTransitionAssets"]?.split(" ") ?? [];
  await Promise.all(sources.map((source) => decodeImage(source, true)));
}

/**
 * The pictures a room shows the moment it comes up: the desktop shelf's
 * shared preview sheet (one image paints every book) and each eager image
 * once the room is on the page. Revealing a room before these decode lays
 * bare paper or empty frames under the reader and then pops them in.
 */
function preparePaint(room: HTMLElement, longest = PAINT_WAIT_MS) {
  if (painted.has(room)) return Promise.resolve();
  const pending: Promise<unknown>[] = [];
  const sheet = room.querySelector<HTMLElement>("[data-atlas-preview-sheet]")?.dataset["atlasPreviewSheet"];
  if (sheet && window.matchMedia("(min-width: 761px)").matches) pending.push(decodeImage(sheet));
  if (room.isConnected) {
    for (const image of room.querySelectorAll<HTMLImageElement>('img[loading="eager"]')) {
      pending.push(image.decode());
    }
  }
  if (pending.length === 0) return Promise.resolve();
  return Promise.race([
    Promise.allSettled(pending).then(() => {
      if (room.isConnected) painted.add(room);
      return undefined;
    }),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, longest);
    }),
  ]);
}

function roomElements(stage: HTMLElement): RoomElements {
  return {
    letter: stage.querySelector<HTMLElement>('[data-about-room="letter"]'),
    shelf: stage.querySelector<HTMLElement>('[data-about-room="bookshelf"]'),
  };
}

/** Says that the rooms start to change. The portrait may answer that its dots will cross with them. */
function announceStart(room: AboutRoom, animated: boolean) {
  carry = undefined;
  const carryOver = (answer: RoomCarry) => {
    carry = answer;
  };
  document.dispatchEvent(
    new CustomEvent("site:room-change", { detail: { animated, carryOver, phase: "start", room } }),
  );
}

function updateMetadata(room: AboutRoom) {
  const page = rooms.get(room);
  document.title = page?.title || aboutRoomTitles[room];
  for (const source of page?.metadata ?? []) {
    const selector =
      source.tagName === "LINK"
        ? 'link[rel="canonical"]'
        : source.hasAttribute("property")
          ? `meta[property="${source.getAttribute("property")}"]`
          : `meta[name="${source.getAttribute("name")}"]`;
    const current = document.head.querySelector(selector);
    if (current) current.replaceWith(source.cloneNode(true));
    else document.head.append(source.cloneNode(true));
  }
}

function settle(stage: HTMLElement, room: AboutRoom, elements = roomElements(stage)) {
  stage.dataset["room"] = room;
  heading = room;
  delete stage.dataset["scrub"];
  delete stage.dataset["roomTransition"];
  delete stage.dataset["roomPending"];
  elements.letter?.style.removeProperty("--drain");
  elements.shelf?.style.removeProperty("opacity");
  // The room out of sight is not rendered, so it needs no `inert`; taking that off again
  // would restyle every book in the frame that shows them.
  for (const element of [elements.letter, elements.shelf]) if (element?.inert) element.inert = false;
  drain = room === "bookshelf" ? 1 : 0;
  markMenuPath(aboutRoomPaths[room]);
  updateMetadata(room);
  document.dispatchEvent(new CustomEvent("site:room-change", { detail: { animated: false, phase: "settled", room } }));
  initScrollFades();
  initOverlayScrollbars();
}

function write(elements: RoomElements, value: number) {
  drain = value;
  elements.letter?.style.setProperty("--drain", value.toFixed(4));
  if (elements.shelf) elements.shelf.style.opacity = Math.max(0, Math.min(1, (value - 0.48) / 0.52)).toFixed(4);
}

/**
 * Start turning the page the moment it is asked for, before the destination
 * has arrived. The clock only ever moves the outgoing room toward its hold, so
 * `showAboutRoom` picks up from the same drain value with nothing to snap.
 */
function soakAboutRoom(stage: HTMLElement, room: AboutRoom, revision: number) {
  markMenuPath(aboutRoomPaths[room]);
  const tier = readEnhancementTier();
  if (tier === "static") {
    stage.dataset["roomPending"] = "";
    return;
  }
  if (!scrubs()) {
    // Mid-glide the page is already moving; it needs no second sign that it heard.
    const leaving = roomElements(stage)[heading === "letter" ? "letter" : "shelf"];
    if (!glide && leaving && room !== heading) endWait = paleRoom(leaving);
    return;
  }
  const begin = () => {
    // A running scrub (a reversal) keeps its own clock until it is replaced.
    if (revision !== requestRevision || (frame && !soaking) || room === heading) return;
    cancelAnimationFrame(frame);
    const elements = roomElements(stage);
    // Leaving the shelf for a letter that may not be on the page yet: the
    // letter cannot own the sheet's flow, so only the books pale, in place.
    const drains = room === "bookshelf";
    const from = drain;
    const hold = SOAK_HOLD[room];
    const started = performance.now();
    if (drains) {
      stage.dataset["scrub"] = "out";
      stage.dataset["roomTransition"] = "scrub";
      if (elements.letter) elements.letter.inert = true;
    }
    const step = (now: number) => {
      if (revision !== requestRevision) {
        frame = 0;
        soaking = false;
        return;
      }
      const value = hold + (from - hold) * Math.exp(-Math.max(0, now - started) / SOAK_MS);
      // The shelf the soak paints into can arrive mid-wait; look it up each frame.
      write(roomElements(stage), value);
      frame = requestAnimationFrame(step);
    };
    soaking = true;
    frame = requestAnimationFrame(step);
  };
  // The scrub needs its masks decoded; until then the letter stays as it is.
  if (room === "letter") begin();
  else
    void prepareTransition(stage)
      .then(begin)
      .catch(() => undefined);
}

function dropWait() {
  endWait?.();
  endWait = undefined;
}

/** Hand the page to a room now, and let the two trade places on top of that. */
function glideToRoom(stage: HTMLElement, room: AboutRoom, elements: RoomElements) {
  const [leaving, arriving] =
    room === "bookshelf" ? [elements.letter, elements.shelf] : [elements.shelf, elements.letter];
  if (!leaving || !arriving) {
    scrollPageToTop();
    settle(stage, room, elements);
    return;
  }
  const swap = () => {
    glide?.cancel();
    dropWait();
    stage.dataset["room"] = room;
    stage.dataset["scrub"] = room === "bookshelf" ? "out" : "in";
    stage.dataset["roomTransition"] = "glide";
    scrollPageToTop();
  };
  heading = room;
  drain = room === "bookshelf" ? 1 : 0;
  glide = glideRooms({ arriving, dotsInPlace: carry?.inPlace, leaving, swap }, () => {
    glide = undefined;
    settle(stage, room, elements);
  });
  markMenuPath(aboutRoomPaths[room]);
  updateMetadata(room);
}

function showAboutRoom(stage: HTMLElement, room: AboutRoom, animate: boolean) {
  // Asked for the room that is already on its way in: let it land.
  if (heading === room && glide) return;
  if (heading === room && !frame && drain === (room === "bookshelf" ? 1 : 0)) {
    settle(stage, room);
    return;
  }
  cancelAnimationFrame(frame);
  frame = 0;
  soaking = false;
  announceStart(room, animate);
  // The ink cannot write the letter back on while the dots are still in front of it. They bring it up instead.
  // Only ink that has already begun to lift goes back the way it came.
  const plain = !scrubs() || (carry !== undefined && room === "letter" && drain > SOAK_HOLD.letter - 0.01);
  if (animate && readEnhancementTier() !== "static" && plain) {
    glideToRoom(stage, room, roomElements(stage));
    return;
  }
  glide?.cancel();
  glide = undefined;
  // Reset before the long bookshelf gives way to the shorter letter; native
  // clamping after that resize would otherwise land inside the stretch tail.
  scrollPageToTop();
  if (!animate || readEnhancementTier() === "static") {
    settle(stage, room);
    return;
  }

  const to = room === "bookshelf" ? 1 : 0;
  const from = drain;
  const ease = to === 1 ? drainEase : fillEase;
  const duration = (to === 1 ? DRAIN_MS : FILL_MS) * Math.abs(to - from);
  const elements = roomElements(stage);
  const started = performance.now();
  // The letter owns the sheet's flow for the whole scrub, even when reversing.
  // Both rooms are mounted, with their final CSS, before that ownership changes.
  stage.dataset["room"] = "letter";
  stage.dataset["scrub"] = to === 1 ? "out" : "in";
  stage.dataset["roomTransition"] = "scrub";
  heading = room;
  if (elements.letter) elements.letter.inert = true;
  if (elements.shelf) elements.shelf.inert = true;
  write(elements, from);
  markMenuPath(aboutRoomPaths[room]);
  updateMetadata(room);
  const step = (now: number) => {
    // A frame's timestamp can precede the clock's start; a negative t would
    // raise the drain curve to a fractional power and write NaN.
    const t = duration === 0 ? 1 : Math.max(0, Math.min(1, (now - started) / duration));
    write(elements, from + (to - from) * ease(t));
    if (t < 1) frame = requestAnimationFrame(step);
    else {
      frame = 0;
      settle(stage, room, elements);
    }
  };
  frame = requestAnimationFrame(step);
}

function readRoom(doc: Document, room: AboutRoom): RoomDocument {
  const element = doc.querySelector<HTMLElement>(`[data-about-room="${room}"]`);
  if (!element) throw new Error("The requested room is missing.");
  const toolbar =
    room === "bookshelf" ? (doc.querySelector<HTMLElement>("[data-room-toolbar]") ?? undefined) : undefined;
  // Data blocks remain available to known feature code; fetched code never runs.
  for (const root of [element, toolbar]) {
    root?.querySelectorAll('script:not([type="application/json"])').forEach((script) => script.remove());
  }
  const page: RoomDocument = {
    element,
    metadata: metadataSelectors.flatMap((selector) => {
      const node = doc.head.querySelector(selector);
      const clone = node?.cloneNode(true);
      return clone instanceof Element ? [clone] : [];
    }),
    title: doc.title,
  };
  if (toolbar) page.toolbar = toolbar;
  return page;
}

function loadStylesheet(source: HTMLLinkElement) {
  const href = new URL(source.getAttribute("href") ?? "", location.origin).href;
  if (new URL(href).origin !== location.origin) {
    return Promise.reject(new Error("Room styles must come from this site."));
  }
  const existing = stylesheetLoads.get(href);
  if (existing) return existing;
  const current = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).find(
    (link) => link.href === href,
  );
  if (current?.sheet) return Promise.resolve();
  const link = current ?? source.cloneNode(true);
  if (!(link instanceof HTMLLinkElement)) {
    return Promise.reject(new Error("The room stylesheet is invalid."));
  }
  link.href = href;
  const promise = new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timeout);
      link.removeEventListener("load", loaded);
      link.removeEventListener("error", failed);
      if (error) {
        stylesheetLoads.delete(href);
        if (!current) link.remove();
        reject(error);
      } else resolve();
    };
    const loaded = () => finish();
    const failed = () => finish(new Error("The room stylesheet could not load."));
    const timeout = window.setTimeout(failed, LOAD_TIMEOUT_MS);
    link.addEventListener("load", loaded, { once: true });
    link.addEventListener("error", failed, { once: true });
    if (!current) document.head.append(link);
  });
  stylesheetLoads.set(href, promise);
  return promise;
}

/**
 * Both rooms carry the site's shared rules. Adding those a second time changes nothing on the page but
 * makes the browser style all of it again, so only the rules that are new here are switched on.
 */
function adoptStyle(source: HTMLStyleElement) {
  const style = document.createElement("style");
  style.textContent = source.textContent;
  style.media = "not all";
  const present = new Set(
    Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText)),
  );
  document.head.append(style);
  const { sheet } = style;
  if (sheet) {
    for (let index = sheet.cssRules.length - 1; index >= 0; index -= 1) {
      if (present.has(sheet.cssRules[index]?.cssText ?? "")) sheet.deleteRule(index);
    }
    // Set on the sheet, because a changed attribute would have some browsers read the text again.
    sheet.media.mediaText = source.media;
  }
}

async function prepareStyles(doc: Document) {
  const styles = new Set(Array.from(document.querySelectorAll("style"), (style) => style.textContent));
  // Also includes generated material styles linked from inside a room.
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  await Promise.all(links.map(loadStylesheet));
  // Material links can live inside the room. Their adopted head copies already
  // own those rules; retaining the originals would parse/apply the sheet twice.
  for (const link of links) link.remove();
  for (const style of doc.querySelectorAll("style")) {
    if (!styles.has(style.textContent)) {
      adoptStyle(style);
      styles.add(style.textContent);
    }
    style.remove();
  }
}

function fetchRoom(room: AboutRoom, priority: RequestPriority = "auto"): Promise<RoomDocument> {
  const cached = rooms.get(room);
  if (cached) return Promise.resolve(cached);
  const existing = pendingRooms.get(room);
  if (existing) return existing.promise;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), LOAD_TIMEOUT_MS);
  const promise = fetch(aboutRoomPaths[room], { priority, signal: controller.signal })
    .then(async (response) => {
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
        throw new Error("The requested room could not load.");
      }
      const html = await response.text();
      await popoverAtRest();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const page = readRoom(doc, room);
      // The native dialogs are for a page without scripts, and are most of what there is to style.
      for (const spare of page.element.querySelectorAll("[data-book-card] [popover]")) spare.remove();
      if (phone.matches) {
        for (const cover of coversOf(page)) cover.loading = "lazy";
      }
      await prepareStyles(doc);
      if (controller.signal.aborted) throw new DOMException("Room request cancelled.", "AbortError");
      rooms.set(room, page);
      return page;
    })
    .finally(() => {
      window.clearTimeout(timeout);
      if (pendingRooms.get(room)?.controller === controller) pendingRooms.delete(room);
    });
  pendingRooms.set(room, { controller, promise });
  return promise;
}

/** The covers a phone's shelf opens on. A shelf waiting out of sight does not fetch them until told to. */
function coversOf(page: RoomDocument) {
  return Array.from(page.element.querySelectorAll<HTMLImageElement>("[data-book-card] img")).slice(0, PHONE_COVERS);
}

/** Put a fetched room on the sheet, out of sight, with the search that goes with it. */
function placeRoom(stage: HTMLElement, page: RoomDocument) {
  const scene = stage.querySelector<HTMLElement>("[data-room-scene]");
  const toolbar = document.querySelector<HTMLElement>("[data-room-toolbar]");
  if (!scene) throw new Error("The sheet is unavailable.");
  // A DOMParser result is connected to its own detached Document. Test the
  // destination scene, rather than isConnected, before adopting the room.
  if (!scene.contains(page.element)) scene.append(page.element);
  // The shelf's search listeners retain this input; never recreate it on return.
  if (page.toolbar && toolbar && !toolbar.firstElementChild) {
    toolbar.append(...Array.from(page.toolbar.childNodes));
  }
}

const idle = async () => {
  await new Promise<void>((resolve) => {
    if (window.requestIdleCallback) window.requestIdleCallback(() => resolve(), { timeout: 1000 });
    else window.setTimeout(resolve, 100);
  });
  await popoverAtRest();
};

/**
 * Do a phone's slow work before the tap, in pieces a tap can slip between. First the room itself,
 * laid out once: `content-visibility: hidden` then keeps that layout, so a tap is left with the glide.
 */
async function layOutRoom(stage: HTMLElement, room: AboutRoom) {
  const current = stillPreparing();
  const page = await fetchRoom(room, "low");
  await idle();
  if (!current() || stage.contains(page.element)) return;
  placeRoom(stage, page);
  await idle();
  if (!current()) return;
  page.element.style.contentVisibility = "visible";
  page.element.getBoundingClientRect();
  page.element.style.removeProperty("content-visibility");
}

/** Then what the room opens with: its first pictures, and the shelf's controllers. */
async function prepareRoom(stage: HTMLElement, room: AboutRoom) {
  const current = stillPreparing();
  await layOutRoom(stage, room);
  if (!current()) return;
  const page = await fetchRoom(room);
  for (const cover of coversOf(page)) cover.loading = "eager";
  await preparePaint(page.element);
  await idle();
  // The letter's controllers watch for a reader, and wait until it has one.
  if (room === "bookshelf" && current()) await mountRoomRuntime(room, page.element, current);
}

/** Preparing stops where it is once the reader asks for a room, which then sees to the rest. */
function stillPreparing() {
  const revision = requestRevision;
  return () => revision === requestRevision && phone.matches && !scrubs();
}

function clearStatus(stage: HTMLElement) {
  window.clearTimeout(statusTimer);
  stage.removeAttribute("aria-busy");
  const status = document.querySelector<HTMLElement>("[data-room-status]");
  if (status) {
    status.hidden = true;
    const label = status.querySelector<HTMLElement>("[data-room-status-label]");
    if (label) label.textContent = "";
  }
}

async function requestRoom(room: AboutRoom, animate: boolean, replaceAddress = true) {
  const stage = stageElement();
  if (!stage) return;
  const revision = ++requestRevision;
  wanted = room;
  clearStatus(stage);
  dropWait();
  for (const [otherRoom, pending] of pendingRooms) {
    if (otherRoom !== room) {
      pending.controller.abort();
      pendingRooms.delete(otherRoom);
    }
  }
  stage.setAttribute("aria-busy", "true");
  statusTimer = window.setTimeout(() => {
    const status = document.querySelector<HTMLElement>("[data-room-status]");
    if (status && revision === requestRevision) {
      const label = status.querySelector<HTMLElement>("[data-room-status-label]");
      if (label) label.textContent = "Loading…";
      status.hidden = false;
    }
  }, 150);
  if (animate) soakAboutRoom(stage, room, revision);
  try {
    const page = await fetchRoom(room);
    if (revision !== requestRevision) return;
    placeRoom(stage, page);
    const mount = () => mountRoomRuntime(room, page.element, () => revision === requestRevision);
    // A room is complete as served, so on a phone its controllers can follow it in.
    const glides = phone.matches && !scrubs();
    if (glides) for (const cover of coversOf(page)) cover.loading = "eager";
    await Promise.all(
      glides
        ? [preparePaint(page.element, GLIDE_PAINT_WAIT_MS)]
        : [mount(), animate ? prepareTransition(stage) : Promise.resolve(), preparePaint(page.element)],
    );
    if (revision !== requestRevision) return;
    clearStatus(stage);
    if (replaceAddress && location.pathname !== aboutRoomPaths[room]) {
      history.replaceState(history.state, "", aboutRoomPaths[room]);
    }
    showAboutRoom(stage, room, animate);
    if (glides) {
      await glide?.done;
      // Starting the room's controllers under the dots would make them stumble.
      await carry?.over;
      if (revision === requestRevision) await mount();
    }
  } catch {
    if (revision !== requestRevision) return;
    clearStatus(stage);
    dropWait();
    // Both rooms are complete public pages. A failed progressive enhancement
    // should continue the link's ordinary navigation without another click.
    location.assign(aboutRoomPaths[room]);
  }
}

function menuRoom(target: EventTarget | null) {
  const link = target instanceof Element ? target.closest<HTMLAnchorElement>(MENU_LINK) : null;
  const path = link?.dataset["siteMenuPath"];
  if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return undefined;
  const url = new URL(link.href);
  if (url.origin !== location.origin || url.pathname.replace(/\/+$/, "") !== path?.replace(/\/+$/, ""))
    return undefined;
  return path === "/" || path === "/bookshelf" ? aboutRoomForPath(path) : undefined;
}

export function bindAboutRooms() {
  const stage = stageElement();
  if (!stage || bound) return;
  bound = true;
  heading = stage.dataset["room"] === "bookshelf" ? "bookshelf" : "letter";
  wanted = heading;
  drain = heading === "bookshelf" ? 1 : 0;
  const initial = readRoom(document, heading);
  rooms.set(heading, initial);
  const initialRoom = heading;
  const initialRevision = requestRevision;
  // The reader has this room's pictures already; coming back to it waits for nothing.
  painted.add(initial.element);
  // The server-rendered room is already complete. Give it a paint opportunity
  // before downloading optional controllers or measuring its scroll surfaces.
  // Navigation stays immediately available and can supersede this first mount.
  requestAnimationFrame(() => {
    window.setTimeout(() => {
      if (requestRevision !== initialRevision) return;
      const current = () => requestRevision === initialRevision;
      const ready = initialRoom === "bookshelf" ? firstCoversShown(initial.element) : Promise.resolve();
      void ready
        .then(() => (current() ? mountRoomRuntime(initialRoom, initial.element, current) : undefined))
        .then(() => {
          if (requestRevision === initialRevision) initScrollFades();
          return undefined;
        })
        .catch((error: unknown) => {
          console.warn("Keeping the static room", error);
        });
    }, 0);
  });

  // Hovering or focusing a tab is intent: fetch that room and decode what it
  // will show first, so the click usually starts a scrub with nothing to wait on.
  const preload = (event: Event) => {
    if (event instanceof PointerEvent && event.pointerType !== "mouse") return;
    if (readEnhancementTier() === "static") return;
    const room = menuRoom(event.target);
    if (room && room !== heading) {
      void Promise.all([
        prepareTransition(stage),
        fetchRoom(room).then((page) => Promise.all([prepareTransition(page.element), preparePaint(page.element)])),
      ]).catch(() => undefined);
    }
  };
  document.addEventListener("pointerover", preload, { passive: true });
  document.addEventListener("focusin", preload);
  // A tab answers the finger, not the click. Safari sends the click late, and not at all for a tap
  // that also stops the page scrolling, which is when a reader reaches for the header.
  let press: { id: number; room: AboutRoom; x: number; y: number } | undefined;
  let answered: { at: number; room: AboutRoom } | undefined;
  document.addEventListener(
    "pointerdown",
    (event) => {
      const room = menuRoom(event.target);
      if (!room || event.pointerType !== "touch" || !event.isPrimary) return;
      press = { id: event.pointerId, room, x: event.clientX, y: event.clientY };
      answered = undefined;
      markMenuPath(aboutRoomPaths[room]);
      if (room === heading || readEnhancementTier() === "static") return;
      void Promise.all([fetchRoom(room), loadRoomRuntime(room)]).catch(() => undefined);
    },
    { passive: true },
  );
  const release = (event: PointerEvent) => {
    if (!press || event.pointerId !== press.id) return;
    const { room, x, y } = press;
    press = undefined;
    if (event.type === "pointerup" && Math.hypot(event.clientX - x, event.clientY - y) <= TAP_SLOP) {
      answered = { at: event.timeStamp, room };
      detach(requestRoom(room, true));
    } else markMenuPath(aboutRoomPaths[wanted]);
  };
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);
  // The first sign of a person — a mouse moving or a touch — fetches the other
  // room's document and the scrub's three small masks while the reader is
  // still reading. Pictures wait for intent; touch devices have no hover, so
  // without this every tap began with a network round trip. Keyboard readers
  // reach the tabs by focus, which already preloads.
  const warmOtherRoom = async () => {
    // The policy can change before the browser is idle (a failed context).
    if (!readAllowsWarmup() || document.hidden) return;
    const room = heading === "letter" ? "bookshelf" : "letter";
    if (phone.matches && !scrubs()) await prepareRoom(stage, room);
    else {
      await Promise.all([prepareTransition(stage), fetchRoom(room).then((page) => prepareTransition(page.element))]);
    }
  };
  if (phone.matches && window.matchMedia("(pointer: coarse)").matches) {
    const warmSoon = () => {
      window.setTimeout(() => {
        if (presence.signal.aborted || !readAllowsWarmup() || document.hidden || scrubs()) return;
        void layOutRoom(stage, heading === "letter" ? "bookshelf" : "letter").catch(() => undefined);
      }, PLACE_DELAY_MS);
      window.setTimeout(() => {
        if (presence.signal.aborted) return;
        presence.abort();
        void warmOtherRoom().catch(() => undefined);
      }, WARM_DELAY_MS);
    };
    if (document.readyState === "complete") warmSoon();
    else window.addEventListener("load", warmSoon, { once: true });
  }
  const presence = new AbortController();
  const warm = (event: PointerEvent) => {
    if (event.type === "pointermove" && event.pointerType === "touch") return;
    presence.abort();
    void clearOfOpening(event)
      .then(idle)
      .then(warmOtherRoom)
      .catch(() => undefined);
  };
  for (const type of ["pointermove", "pointerdown"] as const) {
    document.addEventListener(type, warm, { passive: true, signal: presence.signal });
  }
  document.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const room = menuRoom(event.target);
    if (!room) return;
    event.preventDefault();
    const echo = answered?.room === room && event.timeStamp - answered.at < CLICK_ECHO_MS;
    answered = undefined;
    if (!echo) detach(requestRoom(room, true));
  });
  window.addEventListener("popstate", () => {
    detach(requestRoom(aboutRoomForPath(location.pathname), false, false));
  });
  const finishTransition = () => {
    if (!frame && !glide) return;
    glide?.cancel();
    glide = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    soaking = false;
    settle(stage, heading);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) finishTransition();
  });
  const policyController = new AbortController();
  watchEnhancementPolicy(finishTransition, policyController.signal);
}
