// The paint and the italic face a note needs are left out of the first load. They are fetched and
// decoded once the page is quiet, or as a name is reached for, so a note opens already painted.
import { readAllowsWarmup } from "@bradenm/browser-kit/enhancement-policy";

const QUIET_MS = 1000;
/** Holding the decoded images keeps the browser from dropping them before they are drawn. */
const held = new Map<string, HTMLImageElement>();

function hold(url: string | undefined) {
  if (!url || held.has(url)) return;
  const image = new Image();
  image.src = url;
  held.set(url, image);
  // A failed fetch may be tried again the next time the name is reached for.
  image.decode().catch(() => held.delete(url));
}

function warmShared() {
  // The dates are the only italic in a note, and would otherwise change face after it opens.
  document.fonts.load('italic 1rem "Newsreader"').catch(() => undefined);
  hold(document.querySelector<HTMLElement>("[data-career-modal]")?.dataset["careerDivider"]);
}

/** Ready one name's note; `trail` adds the dabs that only a margin note is joined by. */
export function warmCareerCard(card: HTMLElement | undefined, trail: boolean) {
  if (!card) return;
  warmShared();
  hold(card.dataset["careerStroke"]);
  if (trail) hold(card.dataset["careerDabs"]);
}

/** Ready every note's stroke, about 15 KB with the divider. */
function warmAll() {
  if (!readAllowsWarmup()) return;
  warmShared();
  for (const card of document.querySelectorAll<HTMLElement>("[data-career-card]")) {
    hold(card.dataset["careerStroke"]);
  }
}

function warmSoon() {
  window.setTimeout(warmAll, QUIET_MS);
}

/** Start once the first load is well over, so it costs that load nothing. */
export function warmCareerPaintWhenQuiet() {
  if (document.readyState === "complete") warmSoon();
  else window.addEventListener("load", warmSoon, { once: true });
}
