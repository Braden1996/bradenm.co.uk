const pullResistance = 240;
const followFrequency = 24;
const returnFrequency = 14;

/** Follow the dragged distance with steadily increasing resistance. */
export function paperPullForDistance(distance: number): number {
  const positiveDistance = Math.max(0, distance);

  return positiveDistance / (positiveDistance + pullResistance);
}

/** Advance a critically damped spring without changing its speed between frame rates. */
export function advancePaperPull(
  position: number,
  velocity: number,
  target: number,
  elapsedSeconds: number,
): {
  position: number;
  velocity: number;
} {
  const elapsed = Math.max(0, elapsedSeconds);
  // Soft enough to round off single wheel events on the way up, and softer
  // still on the way back, so letting go reads as the paper settling.
  const frequency = target === 0 ? returnFrequency : followFrequency;
  const displacement = position - target;
  const decay = Math.exp(-frequency * elapsed);
  const coefficient = velocity + frequency * displacement;

  return {
    position: target + (displacement + coefficient * elapsed) * decay,
    velocity: (velocity - frequency * coefficient * elapsed) * decay,
  };
}
