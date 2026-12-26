export const standardRestingHeight = 45;
export const referenceCanvasHeight = 212;
const curvedWashHeight = 53;

/** Each column starts at the same foot and only grows upward during a pull. */
export function paperOverscrollColumnHeight(
  u: number,
  pull: number,
  canvasHeight: number,
  restingHeight: number = standardRestingHeight,
): number {
  const extension = Math.min(1, Math.max(0, pull));
  const rise = 0.08 + 0.92 * (0.5 - 0.5 * Math.cos(u * Math.PI * 2));
  // A taller resting wash raises the whole curve, and its canvas is taller by as much.
  const raised = restingHeight - standardRestingHeight;
  const maximumHeight = Math.max(
    standardRestingHeight,
    (curvedWashHeight * (1 + rise * 2.5) * (canvasHeight - raised)) / referenceCanvasHeight,
  );

  return restingHeight + extension * (maximumHeight - standardRestingHeight);
}
