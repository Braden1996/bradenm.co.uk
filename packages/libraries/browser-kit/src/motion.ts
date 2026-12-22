/** Whether the reader has asked interfaces to avoid non-essential motion. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
