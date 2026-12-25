import { prefersReducedMotion } from "@bradenm/browser-kit/motion";

const SHEET_MS = 260;
const NOTE_MS = 220;
/** From a finger landing on a name to its sheet at rest, with room for a slow tap. */
const TAP_TO_REST_MS = 700;
const TRIGGER = "[data-career-entity]";

/** Animate the content plane; callers retain cancellation, lifecycle and focus ownership. */
export function enterPopover(surface: HTMLElement, spacious = true) {
  if (prefersReducedMotion() || matchMedia("(forced-colors: active)").matches) return undefined;
  // Only opacity and transform move. A blur would repaint the sheet's paper on every frame.
  return surface.animate(
    [
      { opacity: 0, transform: `translateY(${spacious ? 14 : 5}px) scale(${spacious ? 0.975 : 1})` },
      { opacity: 1, offset: 0.45 },
      { opacity: 1, transform: "translateY(0) scale(1)" },
    ],
    { duration: spacious ? SHEET_MS : NOTE_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  );
}

/**
 * Work that starts at a reader's first touch waits here when that touch is opening a popover, so
 * it cannot take the main thread from the entrance.
 */
export async function clearOfOpening(event: Event) {
  if (!(event.target instanceof Element) || !event.target.closest(TRIGGER)) return;
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, TAP_TO_REST_MS);
  });
}
