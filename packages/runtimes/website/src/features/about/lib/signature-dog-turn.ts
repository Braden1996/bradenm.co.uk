export interface DogGaze {
  column: number;
  row: number;
}

/** Degrees between neighbouring drawings. */
export const YAW_STEP = 25;
export const PITCH_STEP = 15;
const TURN_SPEED = 0.24;
const ARRIVAL_TIME = 70;

/** Turn at most 240 degrees per second, easing into the target over 70ms. */
export function advanceSignatureDogGaze(current: DogGaze, target: DogGaze, elapsed: number): DogGaze {
  const yaw = (target.column - current.column) * YAW_STEP;
  const pitch = (target.row - current.row) * PITCH_STEP;
  const distance = Math.hypot(yaw, pitch);
  if (elapsed <= 0 || distance === 0) {
    return current;
  }

  // Integrate the constant-speed segment before the exponential arrival.
  // Splitting a frame at that boundary preserves the same animation timing.
  const arrivalDistance = TURN_SPEED * ARRIVAL_TIME;
  const cruiseTime = Math.max(0, (distance - arrivalDistance) / TURN_SPEED);
  const cruiseElapsed = Math.min(elapsed, cruiseTime);
  const remaining = (distance - TURN_SPEED * cruiseElapsed) * Math.exp(-(elapsed - cruiseElapsed) / ARRIVAL_TIME);
  const amount = remaining < 0.05 && distance <= TURN_SPEED * elapsed ? 1 : 1 - remaining / distance;

  return {
    column: current.column + (target.column - current.column) * amount,
    row: current.row + (target.row - current.row) * amount,
  };
}

/** A full sit-to-lie movement takes 650ms and can reverse at any point. */
export function advanceSignatureDogPose(current: number, target: number, elapsed: number) {
  const distance = Math.min(Math.abs(target - current), (Math.max(0, elapsed) * 6) / 650);
  return current + Math.sign(target - current) * distance;
}
