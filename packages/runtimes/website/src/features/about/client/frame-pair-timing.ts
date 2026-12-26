/** Which two adjacent frames a moment falls between, and how far it is from the first to the second. */
export function framePairAt(seconds: number, frameCount = 48, fps = 12) {
  const time = Number.isFinite(seconds) ? seconds : 6.5 / 12;
  const position = (((time * fps - 0.5) % frameCount) + frameCount) % frameCount;
  const index = Math.floor(position);
  return { index, next: (index + 1) % frameCount, phase: position - index };
}
