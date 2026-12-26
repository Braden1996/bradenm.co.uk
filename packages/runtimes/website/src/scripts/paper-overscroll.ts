import { advancePaperPull, paperPullForDistance } from "@bradenm/browser-kit/paper-overscroll-motion";
import { createPaperOverscrollRenderer } from "@bradenm/browser-kit/paper-overscroll-renderer";
import { createWheelMomentum } from "@bradenm/browser-kit/wheel-momentum";

/** How far a hand can drag the sheet, and how far the sheet lifts for it. */
const travel = 480;
const maximumLift = 133;
/** The fastest that momentum can carry the sheet past the end, in pixels a second. */
const maximumBounceSpeed = 5000;
/** A late frame continues the motion instead of catching up in one leap. */
const longestStep = 1 / 30;
/** Let go once a wheel or trackpad has been quiet for this long. A slowly
 *  turned wheel gets longer, so the sheet does not pump between its notches. */
const shortestReleaseDelay = 80;
const longestReleaseDelay = 240;
/** Touch momentum can still arrive at the end this long after the finger lifts. */
const touchMomentumDuration = 2500;
/** How close a phone's page is to its end when the toolbar's strip joins the wash. */
const edgeDistance = 16;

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
 * over it, and the scrollbar reaches the end when the page does. On a phone the
 * document is the scroller, and its own bounce is given up only near the end.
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
  const revealDuration = 160;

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
        renderer = createPaperOverscrollRenderer(decoration, image, occlusion, foot);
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

  const canHoldEnd = CSS.supports("overscroll-behavior-y", "none");
  const isShelf = page.querySelector('[data-room="bookshelf"]') !== null;
  let viewportWidth = window.innerWidth;

  // The desktop bookshelf clips the wrapper and keeps its table still. A phone's
  // shelf and a pinched page keep the browser's own bounce.
  function enabled() {
    if (reducedMotion.matches || forcedColors.matches || document.hidden) return false;
    if (mobile.matches) return canHoldEnd && !isShelf && (window.visualViewport?.scale ?? 1) < 1.01;
    return getComputedStyle(page).overflowY === "auto";
  }

  function scrollPosition() {
    return mobile.matches ? window.scrollY : page.scrollTop;
  }

  /** Scroll sizes are rounded, so the last pixel already counts as the end. */
  function remainingScroll() {
    // Safari's window grows as its toolbar shrinks; only innerHeight follows it.
    const range = mobile.matches ? root.scrollHeight - window.innerHeight : page.scrollHeight - page.clientHeight;
    const remaining = range - scrollPosition();
    return remaining > 1 ? remaining : 0;
  }

  /** A phone's page carries its wash up the window, so what surrounds the wash has to follow. */
  function followEnd() {
    const remaining = remainingScroll();
    // Take over the bounce only in the half of the page that leads to its end.
    const holds = mobile.matches && enabled() && scrollPosition() > remaining;
    if (holds !== root.hasAttribute("data-paper-holds-end")) root.toggleAttribute("data-paper-holds-end", holds);
    // Safari's toolbar takes the wash's colour once the wash has mostly risen above it.
    const arrived = mobile.matches && !isShelf && remaining < edgeDistance;
    if (arrived !== root.hasAttribute("data-paper-at-end")) root.toggleAttribute("data-paper-at-end", arrived);
    // A stretched wash stays on the end of the page if the page moves under it.
    const offset = mobile.matches && position > 0 && remaining > 0 ? `translateY(${remaining}px)` : "";
    if (decoration.style.transform !== offset) {
      decoration.style.transform = offset;
      occlusion.style.transform = offset;
    }
  }

  /** Whether the end of the page is ours to stretch rather than the browser's. */
  function ownsEnd() {
    return enabled() && (!mobile.matches || root.hasAttribute("data-paper-holds-end"));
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
    if (mobile.matches) followEnd();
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

    const next = advancePaperPull(position, velocity, target, Math.min(longestStep, (now - previousFrame) / 1000));
    previousFrame = now;
    position = Math.min(travel, Math.max(0, next.position));
    velocity = next.velocity;
    if (Math.abs(position - target) < 0.1 && Math.abs(velocity) < 2) {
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

  /** Where a push continues from: a returning sheet is caught where it is. */
  function grip() {
    return target > 0 ? target : position;
  }

  /** Carry the page's speed into the sheet, so it slows down instead of stopping dead. */
  function carry(speed: number) {
    if (!frame) previousFrame = performance.now();
    velocity = Math.max(velocity, Math.min(maximumBounceSpeed, speed));
    schedule();
  }

  function release() {
    if (target === 0) return;
    if (!frame) previousFrame = performance.now();
    target = 0;
    schedule();
  }

  function onScroll(event: Event) {
    if (event.target !== (mobile.matches ? document : page)) return;

    const now = performance.now();
    const scrollTop = scrollPosition();
    const distance = scrollTop - previousScrollTop;
    const elapsed = Math.max(now - previousScrollTime, 8);
    previousScrollTop = scrollTop;
    previousScrollTime = now;
    followEnd();
    if (!ownsEnd()) return;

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
      carry((distance / elapsed) * 1000);
    }
  }

  function onWheel(event: WheelEvent) {
    if (
      event.ctrlKey ||
      event.shiftKey ||
      Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
      !ownsEnd() ||
      !accepts(event.target)
    ) {
      return;
    }

    let unit = 1;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) unit = 16;
    else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) unit = page.clientHeight;
    const delta = event.deltaY * unit;
    const { coasting, started } = momentum.observe(delta, event.timeStamp);
    const interval = event.timeStamp - lastWheel;
    lastWheel = event.timeStamp;
    releaseDelay = started
      ? shortestReleaseDelay
      : Math.min(longestReleaseDelay, Math.max(shortestReleaseDelay, interval * 1.5));
    const remaining = remainingScroll();
    if (started || remaining > 0) metEnd = false;

    if (delta < 0) {
      release();
      return;
    }

    const overflow = delta - remaining;
    if (overflow <= 0 || noteIsOpen()) return;

    // A gesture that arrives from further up brings its speed with it.
    if (!metEnd && !started) carry((delta / Math.max(interval, 8)) * 1000);
    metEnd = true;
    // Once the hand has let go, the rest of the momentum is spent. It neither
    // holds the sheet up nor interrupts its return.
    if (coasting) release();
    else pullTo(grip() + overflow);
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
    if ((change > 0 && ownsEnd()) || target > 0) pullTo(grip() + change);
  }

  function endTouch() {
    if (touchY === undefined) return;
    touchY = undefined;
    touchEndedAt = performance.now();
    release();
  }

  function onResize() {
    // A phone's toolbar resizes the window in the middle of a pull.
    if (!mobile.matches || window.innerWidth !== viewportWidth) reset();
    viewportWidth = window.innerWidth;
    followEnd();
  }

  // Pointing at a page that is near its end is early enough to have the wash
  // ready, so the first pull does not have to fade it in.
  page.addEventListener(
    "pointermove",
    () => {
      if (enabled() && remainingScroll() < 240) prepareDecoration();
    },
    { once: true, passive: true, signal },
  );
  page.addEventListener("scroll", onScroll, { passive: true, signal });
  document.addEventListener("scroll", onScroll, { passive: true, signal });
  window.addEventListener("wheel", onWheel, { passive: true, signal });
  window.addEventListener("touchstart", onTouchStart, { passive: true, signal });
  window.addEventListener("touchmove", onTouchMove, { passive: true, signal });
  window.addEventListener("touchend", endTouch, { passive: true, signal });
  window.addEventListener("touchcancel", endTouch, { passive: true, signal });
  window.addEventListener("blur", reset, { signal });
  window.addEventListener("resize", onResize, { passive: true, signal });
  document.addEventListener("visibilitychange", reset, { signal });
  reducedMotion.addEventListener("change", reset, { signal });
  forcedColors.addEventListener("change", reset, { signal });

  // Newly shown or resized content can change which areas scroll on their own.
  const resizeObserver = new ResizeObserver(() => {
    eligibleTargets = new WeakMap();
    followEnd();
  });
  resizeObserver.observe(content);

  previousScrollTop = scrollPosition();
  followEnd();
  root.dataset["paperOverscrollReady"] = "true";
  paint(true);

  destroyCurrent = () => {
    reset();
    controller.abort();
    resizeObserver.disconnect();
    delete root.dataset["paperOverscrollReady"];
    delete root.dataset["paperHoldsEnd"];
    delete root.dataset["paperAtEnd"];
    destroyCurrent = undefined;
  };
}
