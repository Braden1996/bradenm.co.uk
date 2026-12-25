import type { AtlasBook } from "./atlas-layout";

/**
 * How a book stands on a phone's shelf. The picture printed of it and the live book that is
 * lifted out of its place are both drawn from this, so one can take over from the other.
 *
 * Lengths are fractions of the slot's width. The slot is two by three, and books stand on its
 * foot; the picture runs a little past it on every side for the shadow.
 */
export const SHELF = {
  yaw: 0.3,
  pitch: 0.05,
  slotHeight: 1.5,
  bleed: { side: 0.08, top: 0.03, bottom: 0.11 },
  /** The printed picture, in pixels: close to three to a point on a phone with three to a row. */
  pixels: { width: 384, height: 544 },
};

/** How wide a slot is in the printed picture. */
export const SHELF_SLOT: number = SHELF.pixels.width / (1 + SHELF.bleed.side * 2);

interface ShelfStance {
  /** World units to pixels. */
  scale: number;
  /** The middle of the book, in pixels from the left and the foot of its slot. */
  x: number;
  rise: number;
}

/** Fit a standing book into a slot this many pixels wide, thickness and all. */
export function shelfStance({ width, height, depth }: AtlasBook["profile"], slot: number): ShelfStance {
  const across = width * Math.cos(SHELF.yaw) + depth * Math.sin(SHELF.yaw);
  const tall = height * Math.cos(SHELF.pitch) + depth * Math.sin(SHELF.pitch);
  // Seen this close, the near edge of a turned book is drawn a little larger than its middle.
  const nearer = 1.035;
  const scale = Math.min(slot / (across * nearer), (slot * SHELF.slotHeight) / (tall * nearer));
  return { scale, x: slot / 2, rise: (tall * nearer * scale) / 2 };
}
