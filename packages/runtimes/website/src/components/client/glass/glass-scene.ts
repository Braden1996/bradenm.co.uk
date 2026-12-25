/*
 * What lies under a piece of glass, worked out from the page rather than read from the screen.
 * No browser lets a page look at its own pixels, and Safari will not bend them in CSS, but the
 * shelf already knows where every cover is.
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A cover where it lies on the page, so scrolling moves it without another measurement. */
export interface PlacedCover<Source> extends Box {
  source: Source;
}

/** The covers a lens can see: those within `reach` of the glass, once the page is scrolled. */
export function coversUnder<Source>(
  covers: readonly PlacedCover<Source>[],
  glass: Box,
  scrollY: number,
  reach: number,
): PlacedCover<Source>[] {
  return covers.filter(
    (cover) =>
      cover.x < glass.x + glass.width + reach &&
      cover.x + cover.width > glass.x - reach &&
      cover.y - scrollY < glass.y + glass.height + reach &&
      cover.y + cover.height - scrollY > glass.y - reach,
  );
}

/** Slots on the shared sheet of covers; the one unseen for longest gives way to a new arrival. */
export function createSlots<Source>(count: number) {
  // Insertion order is the order of use, oldest first.
  const held = new Map<Source, number>();

  return {
    find(source: Source): number | undefined {
      const slot = held.get(source);
      if (slot !== undefined) {
        held.delete(source);
        held.set(source, slot);
      }
      return slot;
    },
    claim(source: Source): number {
      const kept = held.get(source);
      if (kept !== undefined) return kept;
      let slot = held.size;
      const [oldest] = held;
      if (slot >= count && oldest) {
        held.delete(oldest[0]);
        slot = oldest[1];
      }
      held.set(source, slot);
      return slot;
    },
  };
}

export interface Spring {
  value: number;
  velocity: number;
}

const STIFFNESS = 260;
const DAMPING = 22;

/** One step of a slightly loose spring. Long frames are cut short so it can never blow up. */
export function stepSpring({ value, velocity }: Spring, target: number, seconds: number): Spring {
  const dt = Math.min(seconds, 1 / 30);
  const next = velocity + ((target - value) * STIFFNESS - velocity * DAMPING) * dt;
  const moved = value + next * dt;
  return Math.abs(target - moved) < 0.002 && Math.abs(next) < 0.02
    ? { value: target, velocity: 0 }
    : { value: moved, velocity: next };
}
