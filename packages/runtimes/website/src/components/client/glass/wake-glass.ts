import { readEnhancementTier } from "@bradenm/browser-kit/enhancement-policy";

const SIGNS_OF_LIFE = ["pointerdown", "touchstart", "scroll", "keydown"] as const;

/**
 * The bars are painted glass from the first paint. The lens that bends the page under them is
 * fetched at the first touch or scroll, so nobody pays for it before there is anything to bend.
 */
export function bindGlassWake() {
  const phone = window.matchMedia("(max-width: 760px)");
  const waiting = new AbortController();
  const wake = () => {
    if (!phone.matches) return;
    waiting.abort();
    // The menu's own paint, which the first paint has no use for, is fetched before it can be opened.
    document.documentElement.dataset["glassAwake"] = "";
    if (readEnhancementTier() === "static") return;
    import("./liquid-glass")
      .then(({ startLiquidGlass }) => startLiquidGlass())
      .catch((error: unknown) => {
        console.warn("Keeping the painted glass", error);
      });
  };
  for (const type of SIGNS_OF_LIFE) {
    window.addEventListener(type, wake, { capture: true, passive: true, signal: waiting.signal });
  }
}
