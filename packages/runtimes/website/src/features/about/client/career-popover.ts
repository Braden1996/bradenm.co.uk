import { detach } from "@bradenm/browser-kit/detach";
// One shared margin annotation, using the real server-rendered career entries.
import { bindHoverDisclosure, type HoverDisclosure } from "@bradenm/browser-kit/hover-disclosure";
import { prefersReducedMotion } from "@bradenm/browser-kit/motion";

import { bindOverlayScrollbar, type OverlayScrollbarController } from "../../../components/client/overlay-scrollbar";
import { clearOfOpening, enterPopover } from "../../../components/popover-kit/popover-motion";
import { initScrollFades } from "../../../scripts/scroll-fade";
import { createCareerNoteConnector } from "../lib/career-note-connector";
import { placeCareerPopover } from "../lib/career-popover-placement";
import { warmCareerCard, warmCareerPaintWhenQuiet } from "./career-paint";

const CARD = "[data-career-card]";
const TRIGGER = "[data-career-entity]";
const FRAME = "[data-career-popover]";
const OPEN_FRAME = `${FRAME}[data-state="open"]`;
const MODAL = "[data-career-modal]";
const PASSAGE = "[data-about-passage]";
const BODY = "[data-career-card-body]";
const SCROLL_STEP = 48;

let activeCard: HTMLElement | undefined;
let activeTrigger: HTMLElement | undefined;
let frameAnimation: Animation | undefined;
let connectorAnimations: Animation[] = [];
let frameEpoch = 0;
let disclosure: HoverDisclosure | undefined;
let modalTrigger: HTMLElement | undefined;
let restoringFocus = false;
const boundModals = new WeakSet<HTMLDialogElement>();
let scrollbar: OverlayScrollbarController = { destroy() {}, refresh() {} };

function frameElement() {
  return document.querySelector<HTMLElement>(FRAME) ?? undefined;
}

function cardFor(trigger: HTMLElement) {
  const href = trigger.getAttribute("href");
  const id = href?.startsWith("#") ? href.slice(1) : undefined;
  const card = id ? document.getElementById(id) : null;

  return card?.matches(CARD) ? card : undefined;
}

function bodyFor(card: ParentNode | undefined) {
  return card?.querySelector<HTMLElement>(BODY);
}

function triggerRect(trigger: HTMLElement) {
  const rect = Array.from(trigger.getClientRects())[0] ?? trigger.getBoundingClientRect();

  return { height: rect.height, left: rect.left, top: rect.top, width: rect.width };
}

function resetBody(body: HTMLElement | null | undefined) {
  if (!body) {
    return;
  }

  body.scrollTop = 0;
}

function bindBody(card: HTMLElement) {
  const body = bodyFor(card);

  scrollbar.destroy();
  scrollbar = { destroy() {}, refresh() {} };
  if (!body) {
    return;
  }

  body.scrollTop = 0;
  scrollbar = bindOverlayScrollbar(body, { mount: frameElement() ?? card });
  initScrollFades(card);
}

function clearFrameGeometry(frame: HTMLElement) {
  frame.style.removeProperty("height");
  frame.style.removeProperty("left");
  frame.style.removeProperty("top");
  frame.style.removeProperty("width");
  delete frame.dataset["placement"];
}

function contentMotionEnabled() {
  return !prefersReducedMotion() && !window.matchMedia("(forced-colors: active)").matches;
}

function passageTextRects(column: HTMLElement, trigger: HTMLElement) {
  const rects: { left: number; top: number; width: number; height: number }[] = [];
  const range = document.createRange();
  // Ranges expose each rendered text line without inserting measurement spans.
  for (const paragraph of column.querySelectorAll("p")) {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // The selected label and its attached punctuation are the destination.
      if (!node.textContent?.trim() || trigger.contains(node)) continue;
      range.selectNodeContents(node);
      rects.push(...range.getClientRects());
    }
  }
  // Painted strokes extend below the text bounds and need their own clearance.
  for (const label of column.querySelectorAll(".inline-entity--stroked .inline-entity__label")) {
    if (trigger.contains(label)) continue;
    const rect = label.getBoundingClientRect();
    const height = Number.parseFloat(getComputedStyle(label).fontSize) * 0.34;
    rects.push({ left: rect.left, top: rect.bottom - height, width: rect.width, height });
  }
  return rects;
}

function positionConnector(trigger: HTMLElement, opening: boolean) {
  for (const animation of connectorAnimations) {
    animation.cancel();
  }
  connectorAnimations = [];
  const frame = frameElement();
  const connector = frame?.querySelector<HTMLElement>("[data-career-connector]");
  connector?.replaceChildren();
  const heading = activeCard?.querySelector<HTMLElement>(".career-card__org");
  const dabs = activeCard?.dataset["careerDabs"];
  const column = document.querySelector<HTMLElement>(PASSAGE);
  const placement = frame?.dataset["placement"];
  if (!frame || !connector || !heading || !dabs || !column || (placement !== "left" && placement !== "right")) {
    return;
  }
  const noteRect = frame.getBoundingClientRect();
  const label = trigger.querySelector(".inline-entity__label") ?? trigger;
  const labelRect = label.getBoundingClientRect();
  const letterSize = Number.parseFloat(getComputedStyle(label).fontSize);
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const columnRect = column.getBoundingClientRect();
  const headingRect = heading.getBoundingClientRect();
  const tenure = activeCard?.querySelector(".career-card__tenure");
  const { arrowhead, trail } = createCareerNoteConnector({
    placement,
    noteRect,
    // The heading's stroke is a 0.4rem box, at most 7rem long, on its bottom edge.
    heading: {
      x: headingRect.left + (placement === "left" ? Math.min(headingRect.width, rem * 7) : 0),
      y: headingRect.bottom - rem * 0.2,
    },
    headingRects: tenure ? [tenure.getBoundingClientRect()] : [],
    triggerRect: labelRect,
    // The word's stroke is a 0.34em box on its bottom edge.
    underlineY: labelRect.bottom - letterSize * 0.17,
    letterSize,
    columnLeft: columnRect.left,
    columnRight: columnRect.right,
    textRects: passageTextRects(column, trigger),
  });
  frame.style.setProperty("--career-note-dabs", `url("${dabs}")`);
  const marks = [...trail, ...arrowhead].map((dab) => {
    const mark = document.createElement("span");
    mark.style.setProperty("--dab-cell", `${dab.cell}`);
    mark.style.left = `${dab.x - noteRect.left}px`;
    mark.style.top = `${dab.y - noteRect.top}px`;
    mark.style.transform = `rotate(${dab.angle}rad) scale(${dab.scale})`;
    return { mark, rest: mark.style.transform };
  });
  connector.append(...marks.map(({ mark }) => mark));
  if (!contentMotionEnabled()) {
    return;
  }

  // Each touch lands, presses and settles before the next; a long trail keeps
  // the same overall pace by landing them closer together.
  const beat = Math.min(opening ? 32 : 26, (opening ? 340 : 280) / Math.max(1, trail.length));
  connectorAnimations = marks.map(({ mark, rest }, index) =>
    mark.animate(
      [
        { opacity: 0, transform: `${rest} scale(0.7)` },
        { opacity: 1, transform: `${rest} scale(1.08)`, offset: 0.6 },
        { opacity: 1, transform: rest },
      ],
      { delay: index * beat, duration: 140, easing: "ease-out", fill: "backwards" },
    ),
  );
  // The first visit fetches the paint. Hold the first touch until it can be seen.
  const animations = connectorAnimations;
  const paint = new Image();
  paint.src = dabs;
  if (paint.complete) return;
  for (const animation of animations) animation.pause();
  void paint
    .decode()
    // Paint that never arrives leaves nothing to see, so the trail may as well run.
    .catch(() => {})
    .finally(() => {
      if (animations === connectorAnimations) for (const animation of animations) animation.play();
    });
}

function modalElement() {
  return document.querySelector<HTMLDialogElement>(MODAL);
}

function placementInput(trigger: HTMLElement) {
  const passage = document.querySelector<HTMLElement>(PASSAGE);
  const column = passage?.getBoundingClientRect();
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);

  return {
    columnLeft: column?.left ?? 0,
    columnRight: column?.right ?? window.innerWidth,
    popoverHeight: 1,
    popoverWidth: rem * 20,
    railGap: 64,
    triggerRect: triggerRect(trigger),
    viewportHeight: window.innerHeight,
    viewportWidth: window.innerWidth,
    // Keep the note above the 45px paper wash and its 12px fade.
    viewportBottomInset: 64,
    viewportTopInset: document.querySelector(".about-template__veil")?.getBoundingClientRect().bottom ?? 28,
  };
}

function returnFrameHome(frame: HTMLElement) {
  document.querySelector("[data-career-popover-home]")?.after(frame);
}

function fitGutterFrame(frame: HTMLElement, card: HTMLElement, input: ReturnType<typeof placementInput>) {
  const placement = placeCareerPopover({ ...input, popoverHeight: card.offsetHeight });
  frame.dataset["placement"] = placement.placement;
  frame.style.height = `${placement.height}px`;
  frame.style.left = `${placement.left}px`;
  frame.style.top = `${placement.top}px`;
  frame.style.width = `${placement.width}px`;
}

/**
 * The first note to open is what fetches the italic face. Its dates can wrap differently once that
 * arrives, which would leave the note a line short of its own text.
 */
function refitAfterFontLoad() {
  const frame = frameElement();
  if (!frame || !activeCard || !activeTrigger || frame.dataset["state"] !== "open") return;
  if (frame.dataset["placement"] === "modal") return;
  const height = frame.offsetHeight;
  frame.style.height = "";
  fitGutterFrame(frame, activeCard, placementInput(activeTrigger));
  if (frame.offsetHeight !== height) positionConnector(activeTrigger, false);
}

function positionFrame(trigger: HTMLElement, opening: boolean, input: ReturnType<typeof placementInput>) {
  const frame = frameElement();
  if (!frame || !activeCard) {
    return false;
  }

  frameEpoch += 1;
  frameAnimation?.cancel();
  returnFrameHome(frame);
  clearFrameGeometry(frame);
  frame.removeAttribute("inert");
  frame.removeAttribute("aria-hidden");

  const preliminary = placeCareerPopover(input);
  if (preliminary.placement === "modal") {
    const modal = modalElement();
    const mount = modal?.querySelector("[data-career-modal-mount]");
    if (!modal || !mount) {
      return false;
    }
    frame.dataset["placement"] = "modal";
    frame.dataset["state"] = "open";
    mount.append(frame);
    modal.setAttribute("aria-labelledby", `${activeCard.id}-title`);
    modal.dataset["state"] = "open";
    modalTrigger = trigger;
    document.documentElement.setAttribute("data-career-modal-open", "");
    if (!modal.open) {
      modal.showModal();
      activeCard.querySelector<HTMLElement>(".career-card__org")?.focus({ preventScroll: true });
    }
    frameAnimation = enterPopover(modal);
    return true;
  }

  frame.dataset["state"] = "measuring";
  // Width first: a long heading or wrapped summary can change the note's height.
  frame.style.width = `${preliminary.width}px`;
  fitGutterFrame(frame, activeCard, input);
  frame.dataset["state"] = "open";

  positionConnector(trigger, opening);
  frameAnimation = enterPopover(frame, false);
  return true;
}

function setActiveCard(selected?: HTMLElement) {
  for (const card of document.querySelectorAll<HTMLElement>(CARD)) {
    if (card === selected) {
      card.dataset["popoverLayer"] = "active";
    } else {
      delete card.dataset["popoverLayer"];
    }
  }
}

function setTriggerState(trigger: HTMLElement | undefined, isOpen: boolean) {
  if (!trigger) {
    return;
  }

  trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
  if (isOpen) {
    trigger.dataset["state"] = "open";
  } else {
    delete trigger.dataset["state"];
  }
}

function open(trigger: HTMLElement, opening = true) {
  const card = cardFor(trigger);

  if (!card || !frameElement()) {
    return;
  }

  // Measure the letter before anything changes, while its layout is still good.
  const input = placementInput(trigger);
  setActiveCard(card);
  activeCard = card;
  activeTrigger = trigger;

  if (!positionFrame(trigger, opening, input)) {
    setActiveCard();
    activeCard = undefined;
    return;
  }

  bindBody(card);
  setTriggerState(trigger, true);
}

function retarget(trigger: HTMLElement, previous: HTMLElement) {
  const incoming = cardFor(trigger);
  const frame = frameElement();
  if (!incoming || !frame) {
    return;
  }
  setTriggerState(previous, false);
  setTriggerState(trigger, true);
  activeTrigger = trigger;
  if (!contentMotionEnabled() || !frame.dataset["state"]) {
    open(trigger, false);
    return;
  }

  // Fade the old note at its existing anchor before placing the replacement.
  // A new target invalidates this completion, so fast sweeps reveal only the
  // last name the reader settles on, without moving old text across the page.
  const epoch = ++frameEpoch;
  const style = getComputedStyle(frame);
  const opacity = style.opacity;
  const transform = style.transform;
  frameAnimation?.cancel();
  frame.dataset["state"] = "switching";
  frame.setAttribute("inert", "");
  frame.setAttribute("aria-hidden", "true");
  frameAnimation = frame.animate(
    [
      { opacity, transform },
      { opacity: 0, transform },
    ],
    {
      duration: 90,
      easing: "ease-out",
      fill: "forwards",
    },
  );
  void frameAnimation.finished
    .then(() => {
      if (epoch === frameEpoch) {
        open(trigger, false);
      }
      return undefined;
    })
    .catch(() => {});
}

function resetFrame() {
  const modal = modalElement();
  restoringFocus = true;
  if (modal?.open) {
    modal.close();
    modalTrigger?.focus({ preventScroll: true });
  }
  restoringFocus = false;
  modalTrigger = undefined;
  if (modal) {
    delete modal.dataset["state"];
  }
  document.documentElement.removeAttribute("data-career-modal-open");
  for (const animation of connectorAnimations) {
    animation.cancel();
  }
  connectorAnimations = [];
  setActiveCard();
  for (const card of document.querySelectorAll<HTMLElement>(CARD)) {
    resetBody(bodyFor(card));
  }
  const frame = frameElement();
  if (frame) {
    returnFrameHome(frame);
    delete frame.dataset["state"];
    frame.removeAttribute("inert");
    frame.removeAttribute("aria-hidden");
    clearFrameGeometry(frame);
  }
}

function close(immediate = false) {
  const frame = frameElement();
  const epoch = ++frameEpoch;
  scrollbar.destroy();
  scrollbar = { destroy() {}, refresh() {} };
  activeCard = undefined;
  activeTrigger = undefined;
  for (const trigger of document.querySelectorAll<HTMLElement>(TRIGGER)) {
    setTriggerState(trigger, false);
  }

  if (!frame || !frame.dataset["state"] || immediate || !contentMotionEnabled()) {
    frameAnimation?.cancel();
    resetFrame();
    return;
  }

  // Leave the current ink in place until it has faded. The epoch prevents a
  // completed exit from clearing a note reopened during those final frames.
  const modal = modalElement();
  const surface = modal?.open ? modal : frame;
  const style = getComputedStyle(surface);
  const opacity = style.opacity;
  const transform = style.transform;
  frameAnimation?.cancel();
  frame.dataset["state"] = "closing";
  if (modal?.open) {
    modal.dataset["state"] = "closing";
  }
  frame.setAttribute("inert", "");
  frame.setAttribute("aria-hidden", "true");
  frameAnimation = surface.animate(
    [
      { opacity, transform },
      { opacity: 0, transform: modal?.open ? "translateY(6px) scale(0.99)" : transform },
    ],
    { duration: 180, easing: "ease-out", fill: "forwards" },
  );
  void frameAnimation.finished
    .then(() => {
      if (epoch === frameEpoch) {
        resetFrame();
        frameAnimation?.cancel();
      }
      return undefined;
    })
    .catch(() => {});
}

function scrollBodyByKey(body: HTMLElement, key: string): boolean {
  if (body.scrollHeight <= body.clientHeight) {
    return false;
  }

  const pageStep = Math.max(SCROLL_STEP, body.clientHeight * 0.8);
  let nextScrollTop: number | undefined;

  switch (key) {
    case "ArrowDown":
      nextScrollTop = body.scrollTop + SCROLL_STEP;
      break;
    case "ArrowUp":
      nextScrollTop = body.scrollTop - SCROLL_STEP;
      break;
    case "End":
      nextScrollTop = body.scrollHeight;
      break;
    case "Home":
      nextScrollTop = 0;
      break;
    case "PageDown":
      nextScrollTop = body.scrollTop + pageStep;
      break;
    case "PageUp":
      nextScrollTop = body.scrollTop - pageStep;
      break;
  }

  if (nextScrollTop === undefined) {
    return false;
  }
  body.scrollTop = nextScrollTop;

  return true;
}

let wired = false;

function initialize() {
  const modal = modalElement();
  if (modal && !boundModals.has(modal)) {
    boundModals.add(modal);
    modal.addEventListener("cancel", (event) => {
      event.preventDefault();
      disclosure?.close();
    });
    let pressedBackdrop = false;
    const outsidePanel = (event: MouseEvent) => {
      const rect = modal.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };
    modal.addEventListener("pointerdown", (event) => {
      pressedBackdrop = event.target === modal && outsidePanel(event);
    });
    modal.addEventListener("click", (event) => {
      const closeButton = event.target instanceof Element && event.target.closest("[data-career-modal-close]");
      if (closeButton || (pressedBackdrop && event.target === modal && outsidePanel(event))) {
        disclosure?.close();
      }
      pressedBackdrop = false;
    });
  }
  for (const trigger of document.querySelectorAll<HTMLElement>(TRIGGER)) {
    setTriggerState(trigger, false);
  }
}

export function bindCareerPopoverLifecycle() {
  if (!window.matchMedia("(scripting: enabled)").matches) {
    return;
  }

  initialize();
  if (wired) {
    return;
  }
  wired = true;

  disclosure = bindHoverDisclosure({
    close,
    closeOnScroll: () => !modalElement()?.open,
    closeOnLeave: () => !modalElement()?.open,
    opensOnRest: (trigger) => !restoringFocus && placeCareerPopover(placementInput(trigger)).placement !== "modal",
    closeGrace: 600,
    keydown(event) {
      if (frameElement()?.dataset["state"] !== "open") {
        return false;
      }
      if (event.key === "Tab" && !event.shiftKey) {
        const link = activeCard?.querySelector<HTMLAnchorElement>("a[href]");
        if (link) {
          link.focus({ preventScroll: true });
          return true;
        }
      }
      const body = bodyFor(activeCard);
      return Boolean(body && scrollBodyByKey(body, event.key));
    },
    open,
    retarget,
    surfaceSelector: `${OPEN_FRAME}, ${MODAL}[open]`,
    triggerSelector: TRIGGER,
  });

  // A pointer lands, or rests, a moment before the note opens: long enough to fetch its paint.
  const reach = (event: Event) => {
    const trigger = event.target instanceof Element && event.target.closest<HTMLElement>(TRIGGER);
    if (trigger) warmCareerCard(cardFor(trigger), !window.matchMedia("(max-width: 999px)").matches);
  };
  document.addEventListener(
    "pointerdown",
    (event) => {
      detach(clearOfOpening(event));
    },
    { passive: true },
  );
  for (const type of ["pointerdown", "pointerover", "focusin"] as const) {
    document.addEventListener(type, reach, { passive: true });
  }
  warmCareerPaintWhenQuiet();

  document.addEventListener("keydown", (event) => {
    if (
      !modalElement()?.open &&
      event.key === "Tab" &&
      event.shiftKey &&
      activeCard?.querySelector("a[href]") === document.activeElement
    ) {
      event.preventDefault();
      activeTrigger?.focus({ preventScroll: true });
    }
  });
  document.fonts.addEventListener("loadingdone", refitAfterFontLoad);
  document.addEventListener("site:room-change", (event) => {
    if (event.detail.phase === "start") close(true);
  });
}
