import { readAllowsWarmup, readEnhancementTier, watchEnhancementPolicy } from "@bradenm/browser-kit/enhancement-policy";

import { LETTER_AWAY } from "../lib/about-room";

/** A finger has left the page alone this long before the dots are fetched, so that they never slow a scroll or a tap. */
const AFTER_TOUCH_MS = 1000;

let bound = false;
let warmed = false;
let pending: Promise<void> | undefined;
let initializePortrait: (() => void) | undefined;
let requestedTouch: HTMLElement | undefined;
let touch: { root: HTMLElement; x: number; y: number } | undefined;

function portraitFor(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>(".about-portrait") : null;
}

function syncAccessibility() {
  for (const root of document.querySelectorAll<HTMLElement>(".about-portrait")) {
    const interactive = readEnhancementTier() !== "static" && !root.hasAttribute("data-enhancement-unavailable");
    root.setAttribute("role", interactive ? "button" : "img");
    root.setAttribute(
      "aria-label",
      interactive
        ? "Interactive portrait of Braden eating gelato. Click or press Enter to start again."
        : "Braden smiling while eating gelato, rendered as a typographic portrait.",
    );
    if (interactive) root.tabIndex = 0;
    else root.removeAttribute("tabindex");
  }
}

function requestPortrait(root: HTMLElement) {
  if (
    document.hidden ||
    root.closest(LETTER_AWAY) ||
    root.hasAttribute("data-enhancement-unavailable") ||
    readEnhancementTier() === "static"
  )
    return false;
  root.dataset["enhancementRequested"] = "";
  if (initializePortrait) {
    initializePortrait();
    root.dispatchEvent(new Event("site:portrait-intent"));
    return true;
  }
  pending ??= import("./about-portrait")
    .then(({ bindAboutPortraitLifecycle }) => {
      initializePortrait = bindAboutPortraitLifecycle;
      if (root.isConnected && readEnhancementTier() !== "static") {
        initializePortrait();
        root.dispatchEvent(new Event("site:portrait-intent"));
      }
      return undefined;
    })
    .catch((error: unknown) => {
      console.warn("about-portrait: keeping the static portrait", error);
    })
    .finally(() => {
      pending = undefined;
    });
  return true;
}

function clearTouch() {
  if (requestedTouch) {
    delete requestedTouch.dataset["enhancementTouchX"];
    delete requestedTouch.dataset["enhancementTouchY"];
    requestedTouch = undefined;
  }
  touch = undefined;
}

function warmUp() {
  if (warmed || !readAllowsWarmup()) return;
  for (const root of document.querySelectorAll<HTMLElement>(".about-portrait")) {
    if (requestPortrait(root)) warmed = true;
  }
}

function warmAfterTouch() {
  let waiting = 0;
  const again = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || warmed) return;
    window.clearTimeout(waiting);
    if (event.type === "pointerdown") return;
    waiting = window.setTimeout(() => {
      if (window.requestIdleCallback) window.requestIdleCallback(warmUp, { timeout: 2000 });
      else warmUp();
    }, AFTER_TOUCH_MS);
  };
  for (const type of ["pointerdown", "pointerup", "pointercancel"] as const) {
    document.addEventListener(type, again, { passive: true });
  }
}

/**
 * The page is complete with its still portrait, and fetches nothing more until
 * a person is there. A mouse moving anywhere on the sheet, or the end of a first
 * touch, brings the dots to life behind the identical still, so that they are
 * ready when the pointer reaches them.
 */
export function bindVisiblePortraitLifecycle() {
  syncAccessibility();
  if (bound) return;
  bound = true;
  watchEnhancementPolicy(syncAccessibility, new AbortController().signal);
  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType !== "touch") warmUp();
    },
    { passive: true },
  );
  warmAfterTouch();
  document.addEventListener("pointerover", (event) => {
    const root = portraitFor(event.target);
    if (root && event.pointerType !== "touch") requestPortrait(root);
  });
  document.addEventListener("pointerdown", (event) => {
    const root = portraitFor(event.target);
    if (root && event.isPrimary && event.pointerType === "touch") {
      touch = { root, x: event.clientX, y: event.clientY };
    }
  });
  document.addEventListener("pointermove", (event) => {
    if (!touch || !event.isPrimary || event.pointerType !== "touch") return;
    const dx = Math.abs(event.clientX - touch.x);
    const dy = Math.abs(event.clientY - touch.y);
    if (Math.max(dx, dy) < 8) return;
    if (dx > dy) {
      requestedTouch = touch.root;
      requestedTouch.dataset["enhancementTouchX"] = String(touch.x);
      requestedTouch.dataset["enhancementTouchY"] = String(touch.y);
      requestPortrait(touch.root);
    }
    touch = undefined;
  });
  document.addEventListener("pointerup", clearTouch);
  document.addEventListener("pointercancel", clearTouch);
  document.addEventListener("keydown", (event) => {
    const root = portraitFor(event.target);
    if (root && root.getAttribute("role") === "button" && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      requestPortrait(root);
    }
  });
}
