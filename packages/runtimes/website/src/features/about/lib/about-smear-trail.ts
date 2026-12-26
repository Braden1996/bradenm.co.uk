import type { BrushPoint } from "@bradenm/portrait-dots/brush-path";

export const WIDTH = 1440;
export const HEIGHT = 800;
const PICKUP_SPACING = 2;
const SMEAR_REACH = 45;
const MAX_MOVE = Math.hypot(WIDTH, HEIGHT) * 2;
export const CONTACT_ALPHA = 0.13;

type Pigment = readonly [number, number, number];
export interface SmearContact {
  pigment: Pigment;
  alpha: number;
}
export interface SmearMark {
  from: BrushPoint;
  to: BrushPoint;
  pigment: Pigment;
  load: number;
}
/** A little material caught on a dry brush; only travelled distance spends it. */
export function createSmearTrail(
  sample: (point: BrushPoint) => SmearContact | undefined,
  deposit: (mark: SmearMark) => void,
) {
  let pigment: Pigment | undefined;
  let remaining = 0;

  function lift() {
    pigment = undefined;
    remaining = 0;
  }

  function move(from: BrushPoint, to: BrushPoint) {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const distance = Math.hypot(dx, dy);
    if (!Number.isFinite(distance) || distance > MAX_MOVE) {
      lift();
      return;
    }
    if (distance === 0) return;

    const count = Math.ceil(distance / PICKUP_SPACING);
    const step = distance / count;
    for (let index = 0; index < count; index += 1) {
      const start = index / count;
      const middle = (index + 0.5) / count;
      const contact = sample([from[0] + dx * middle, from[1] + dy * middle]);
      if (contact && contact.alpha >= CONTACT_ALPHA) {
        pigment = contact.pigment;
        remaining = SMEAR_REACH;
      }
      if (!pigment || remaining <= 0) continue;

      const travelled = Math.min(step, remaining);
      const end = start + travelled / distance;
      deposit({
        from: [from[0] + dx * start, from[1] + dy * start],
        to: [from[0] + dx * end, from[1] + dy * end],
        pigment,
        load: (remaining - travelled * 0.5) / SMEAR_REACH,
      });
      remaining -= travelled;
    }
  }

  return { move, lift };
}
