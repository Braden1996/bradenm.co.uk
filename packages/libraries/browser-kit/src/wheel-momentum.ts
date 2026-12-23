/** A pause this long means the next wheel event starts a new gesture. */
const gestureGap = 250;
/** Compare the speed across two neighbouring windows of this length. */
const comparisonWindow = 80;
const eventsPerWindow = 3;

interface WheelSample {
  delta: number;
  elapsed: number;
  time: number;
}

function speedOf(samples: WheelSample[]) {
  let distance = 0;
  let elapsed = 0;
  for (const sample of samples) {
    distance += sample.delta;
    elapsed += sample.elapsed;
  }

  return elapsed > 0 ? distance / elapsed : 0;
}

interface WheelMomentum {
  /** Record one event and report whether the hand has already let go. */
  observe: (delta: number, time: number) => { coasting: boolean; started: boolean };
}

/**
 * Tell a hand on the trackpad from the momentum that follows it.
 *
 * Browsers report both as the same wheel events. Momentum gives itself away by
 * slowing steadily. Speeds are measured against elapsed time, so events that a
 * busy frame merges together do not look like a change of pace. A wheel's
 * separate notches are too sparse to compare and always count as deliberate.
 */
export function createWheelMomentum(): WheelMomentum {
  let samples: WheelSample[] = [];
  let previousTime = Number.NEGATIVE_INFINITY;
  let previousDirection = 0;
  let coasting = false;
  let slowest = 0;

  return {
    observe(delta, time) {
      const direction = Math.sign(delta);
      const elapsed = time - previousTime;
      const started = elapsed > gestureGap || direction !== previousDirection;
      previousTime = time;
      previousDirection = direction;

      if (started) {
        samples = [];
        coasting = false;
        return { coasting, started };
      }

      samples.push({ delta: Math.abs(delta), elapsed, time });
      samples = samples.filter((sample) => time - sample.time < comparisonWindow * 2);
      const recent = samples.filter((sample) => time - sample.time < comparisonWindow);
      const earlier = samples.filter((sample) => time - sample.time >= comparisonWindow);

      if (coasting) {
        const latest = speedOf(samples.slice(-2));
        slowest = Math.min(slowest, latest);
        // Momentum never speeds up, so a clear rise is a fresh push.
        if (samples.length >= 2 && latest > slowest * 1.5 + 0.15) {
          coasting = false;
          samples = [];
        }
      } else if (
        recent.length >= eventsPerWindow &&
        earlier.length >= eventsPerWindow &&
        speedOf(recent) < speedOf(earlier) * 0.88
      ) {
        coasting = true;
        slowest = speedOf(recent);
      }

      return { coasting, started };
    },
  };
}
