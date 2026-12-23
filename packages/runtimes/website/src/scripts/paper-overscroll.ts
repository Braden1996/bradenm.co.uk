import { advancePaperPull, paperPullForDistance } from "@bradenm/browser-kit/paper-overscroll-motion";
import { createPaperOverscrollRenderer } from "@bradenm/browser-kit/paper-overscroll-renderer";
import { createWheelMomentum } from "@bradenm/browser-kit/wheel-momentum";

/** How far a hand can drag the sheet, and how far the sheet lifts for it. */
const travel = 480;
const maximumLift = 133;
/** The furthest that momentum alone carries the sheet when it meets the end. */
const maximumBounce = 160;
/** Let go once a wheel or trackpad has been quiet for this long. A slowly
 *  turned wheel gets longer, so the sheet does not pump between its notches. */
const shortestReleaseDelay = 80;
const longestReleaseDelay = 240;
/** Touch momentum can still arrive at the end this long after the finger lifts. */
const touchMomentumDuration = 2500;

let destroyCurrent: (() => void) | undefined;
let lifecycleBound = false;

function noteIsOpen() {
  return document.querySelector('[data-career-popover]:is([data-state="open"], [data-state="measuring"])');
}

/**
 * Stretch the foot of the sheet when a pull continues past the end of the page.
 *
 * The page itself never scrolls further than its content. The pull is separate
 * from the scroll position, so momentum and the returning spring cannot fight
 * over it, and the scrollbar reaches the end when the page does.
 */
export function initPaperOverscroll() {
  if (!lifecycleBound) {
    lifecycleBound = true;
    document.addEventListener("site:room-change", (event) => {
      if (event.detail.phase === "start") destroyCurrent?.();
      else initPaperOverscroll();
    });
  }

  destroyCurrent?.();

  const rawDecoration = document.querySelector<HTMLCanvasElement>("[data-paper-overscroll]");
  const rawOcclusion = document.querySelector<HTMLCanvasElement>("[data-paper-occlusion]");
  const rawPage = document.querySelector<HTMLElement>(".page-wrap");
  const rawContent = rawPage?.querySelector<HTMLElement>(":scope > .panel-shell");
  const rawFoot = rawPage?.querySelector<HTMLElement>(":scope > [data-paper-foot-wash]");

  if (!rawDecoration || !rawOcclusion || !rawPage || !rawContent || !rawFoot) {
    return;
  }

  const decoration = rawDecoration;
  const occlusion = rawOcclusion;
  const page = rawPage;
  const content = rawContent;
  const foot = rawFoot;
  let renderer: ReturnType<typeof createPaperOverscrollRenderer>;
  let preparingDecoration = false;
  let decorationReadyAt = Number.POSITIVE_INFINITY;
  const revealDuration = 80;

  function prepareDecoration() {
    if (preparingDecoration) return;
    const source = decoration.dataset["overscrollSrc"];
    if (!source) return;
    preparingDecoration = true;
    const image = new Image();
    image.decoding = "async";
    image.src = source;
    void image.decode().then(
      () => {
        if (signal.aborted) return;
        renderer = createPaperOverscrollRenderer(decoration, image, occlusion);
        if (!renderer) return;
        decorationReadyAt = performance.now();
        return schedule();
      },
      () => {
        // The anchored wash remains visible if the optional image cannot load.
      },
    );
  }
  const root = document.documentElement;
  const mobile = window.matchMedia("(max-width: 760px)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const forcedColors = window.matchMedia("(forced-colors: active)");
  const controller = new AbortController();
  const { signal } = controller;
  let momentum = createWheelMomentum();
  /** Where the hand has pulled to, and where the sheet has followed it. */
  let target = 0;
  let position = 0;
  let velocity = 0;
  let paintedPosition = 0;
  let paintedReveal = 0;
  let frame = 0;
  let previousFrame = 0;
  let lastInput = 0;
  let lastWheel = Number.NEGATIVE_INFINITY;
  let releaseDelay = shortestReleaseDelay;
  /** Whether this gesture has already met the end of the page. */
  let metEnd = false;
  let touchY: number | undefined;
  let touchEndedAt = Number.NEGATIVE_INFINITY;
  let previousScrollTop = 0;
  let previousScrollTime = 0;
  let eligibleTargets = new WeakMap<Element, boolean>();

  // Phones bounce the document themselves, so only the page wrapper is pulled.
  // The desktop bookshelf clips the wrapper and keeps its table still.
  function enabled() {
    return (
      !mobile.matches &&
      !reducedMotion.matches &&
      !forcedColors.matches &&
      !document.hidden &&
      getComputedStyle(page).overflowY === "auto"
    );
  }

  /** Scroll sizes are rounded, so the last pixel already counts as the end. */
  function remainingScroll() {
    const remaining = page.scrollHeight - page.clientHeight - page.scrollTop;
    return remaining > 1 ? remaining : 0;
  }

  function accepts(eventTarget: EventTarget | null) {
    if (!(eventTarget instanceof Element)) {
      return false;
    }

    // The page's thumb lives beside its scroller, so forwarded wheel input
    // arrives from the viewport rail. Nested shelves keep their own boundary.
    if (eventTarget.closest("[data-overlay-scrollbar-viewport]")) {
      return true;
    }

    const cached = eligibleTargets.get(eventTarget);
    if (cached !== undefined) {
      return cached;
    }

    let element: Element | null = eventTarget;

    while (element && element !== page) {
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)) {
        eligibleTargets.set(eventTarget, false);
        return false;
      }
      element = element.parentElement;
    }

    const accepted = element === page;
    eligibleTargets.set(eventTarget, accepted);
    return accepted;
  }

  function paint(force = false) {
    const reveal = Math.min(1, Math.max(0, (performance.now() - decorationReadyAt) / revealDuration));
    if (!force && position === paintedPosition && (position === 0 || reveal === paintedReveal)) {
      return;
    }

    const wasResting = paintedPosition === 0;
    paintedPosition = position;
    paintedReveal = reveal;
    const pull = paperPullForDistance(position) / paperPullForDistance(travel);

    if (position > 0) {
      prepareDecoration();
      // The paper grain is painted on the page rather than the sheet, so it
      // must receive the same lift or the writing slides over its texture.
      page.style.setProperty("--paper-lift", `${-pull * maximumLift}px`);
      if (wasResting) {
        content.style.willChange = "transform";
        content.style.transform = "translate3d(0, var(--paper-lift), 0)";
      }
    } else {
      page.style.removeProperty("--paper-lift");
      content.style.removeProperty("transform");
      content.style.removeProperty("will-change");
    }

    // The canvas begins with the same flat wash, then only stretches upward.
    // Swap the surfaces without a crossfade: blending two translucent washes
    // would briefly thin the colour even when they have the same palette.
    renderer?.paint(pull * reveal);
    const showingStretch = position > 0 && renderer !== undefined;
    decoration.style.opacity = showingStretch ? "1" : "0";
    occlusion.style.opacity = showingStretch ? "1" : "0";
    foot.style.opacity = showingStretch ? "0" : "1";
  }

  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    renderer?.resize();
    target = 0;
    position = 0;
    velocity = 0;
    metEnd = false;
    touchY = undefined;
    momentum = createWheelMomentum();
    eligibleTargets = new WeakMap();
    paint(true);
  }

  function animate(now: number) {
    frame = 0;
    // Fixed notes need their original containing block and a stationary sheet.
    if (!enabled() || noteIsOpen()) {
      reset();
      return;
    }

    if (touchY === undefined && now - lastInput >= releaseDelay) target = 0;

    const next = advancePaperPull(position, velocity, target, (now - previousFrame) / 1000);
    previousFrame = now;
    position = Math.min(travel, Math.max(0, next.position));
    velocity = next.velocity;
    if (Math.abs(position - target) < 0.5 && Math.abs(velocity) < 10) {
      position = target;
      velocity = 0;
    }
    paint();

    const revealing = Number.isFinite(decorationReadyAt) && paintedReveal < 1;
    const waitingForRelease = touchY === undefined && target > 0;
    if (position !== target || waitingForRelease || (position > 0 && revealing)) schedule();
  }

  function schedule() {
    if (!frame) {
      if (position === target && velocity === 0) previousFrame = performance.now();
      frame = requestAnimationFrame(animate);
    }
  }

  function pullTo(distance: number) {
    // Start the clock before moving the target: a resting sheet has no history.
    if (!frame) previousFrame = performance.now();
    target = Math.min(travel, Math.max(0, distance));
    lastInput = performance.now();
    if (target > 0) prepareDecoration();
    schedule();
  }

  function release() {
    if (target === 0) return;
    if (!frame) previousFrame = performance.now();
    target = 0;
    schedule();
  }

  function onScroll(event: Event) {
    if (event.target !== page) return;

    const now = performance.now();
    const distance = page.scrollTop - previousScrollTop;
    const elapsed = Math.max(now - previousScrollTime, 8);
    previousScrollTop = page.scrollTop;
    previousScrollTime = now;
    if (!enabled()) return;

    const remaining = remainingScroll();
    if (remaining < 240) prepareDecoration();
    // Touch momentum has no events of its own. Carry its speed into one bounce.
    if (
      remaining === 0 &&
      distance > 0 &&
      touchY === undefined &&
      now - touchEndedAt < touchMomentumDuration &&
      !noteIsOpen()
    ) {
      touchEndedAt = Number.NEGATIVE_INFINITY;
      pullTo(Math.min(maximumBounce, (distance / elapsed) * 32));
    }
  }

  function onWheel(event: WheelEvent) {
    if (
      event.ctrlKey ||
      event.shiftKey ||
      Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
      !enabled() ||
      !accepts(event.target)
    ) {
      return;
    }

    let unit = 1;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) unit = 16;
    else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) unit = page.clientHeight;
    const delta = event.deltaY * unit;
    const { coasting, started } = momentum.observe(delta, event.timeStamp);
    const interval = started || coasting ? 0 : (event.timeStamp - lastWheel) * 1.5;
    lastWheel = event.timeStamp;
    releaseDelay = Math.min(longestReleaseDelay, Math.max(shortestReleaseDelay, interval));
    const remaining = remainingScroll();
    if (started || remaining > 0) metEnd = false;

    if (delta < 0) {
      release();
      return;
    }

    const overflow = delta - remaining;
    if (overflow <= 0 || noteIsOpen()) return;

    if (!coasting) pullTo(target + overflow);
    // Momentum that arrives from further up gives one bounce. The rest of it
    // is spent, so it neither holds the sheet up nor interrupts its return.
    else if (!metEnd) pullTo(Math.max(target, Math.min(maximumBounce, delta * 2)));
    metEnd = true;
  }

  function onTouchStart(event: TouchEvent) {
    const touch = event.touches[0];
    touchEndedAt = Number.NEGATIVE_INFINITY;
    if (touch && event.touches.length === 1 && enabled() && accepts(event.target)) touchY = touch.clientY;
    else endTouch();
  }

  function onTouchMove(event: TouchEvent) {
    const touch = event.touches[0];
    if (touchY === undefined || !touch || noteIsOpen()) return;
    const delta = touchY - touch.clientY;
    touchY = touch.clientY;
    const change = delta > 0 ? Math.max(0, delta - remainingScroll()) : delta;
    if (change > 0 || target > 0) pullTo(target + change);
  }

  function endTouch() {
    if (touchY === undefined) return;
    touchY = undefined;
    touchEndedAt = performance.now();
    release();
  }

  page.addEventListener("scroll", onScroll, { passive: true, signal });
  window.addEventListener("wheel", onWheel, { passive: true, signal });
  window.addEventListener("touchstart", onTouchStart, { passive: true, signal });
  window.addEventListener("touchmove", onTouchMove, { passive: true, signal });
  window.addEventListener("touchend", endTouch, { passive: true, signal });
  window.addEventListener("touchcancel", endTouch, { passive: true, signal });
  window.addEventListener("blur", reset, { signal });
  window.addEventListener("resize", reset, { passive: true, signal });
  document.addEventListener("visibilitychange", reset, { signal });
  reducedMotion.addEventListener("change", reset, { signal });
  forcedColors.addEventListener("change", reset, { signal });

  // Newly shown or resized content can change which areas scroll on their own.
  const resizeObserver = new ResizeObserver(() => {
    eligibleTargets = new WeakMap();
  });
  resizeObserver.observe(content);

  previousScrollTop = page.scrollTop;
  root.dataset["paperOverscrollReady"] = "true";
  paint(true);

  destroyCurrent = () => {
    reset();
    controller.abort();
    resizeObserver.disconnect();
    delete root.dataset["paperOverscrollReady"];
    destroyCurrent = undefined;
  };
}
