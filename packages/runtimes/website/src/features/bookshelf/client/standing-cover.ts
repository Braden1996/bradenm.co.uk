import type { AtlasBook } from "@bradenm/bookshelf/atlas-layout";
import { printInHand, printInSlot } from "@bradenm/bookshelf/atlas-standing";

const LIFT = { duration: 440, easing: "cubic-bezier(0.22, 0.9, 0.24, 1)" };
const RETURN = { duration: 220, easing: "cubic-bezier(0.4, 0, 0.2, 1)" };
/** How long the live book and its picture take to change places. */
const SWAP = 110;

interface StandingCover {
  /** Resolves once the book is in the reader's hands, or on its way back. */
  arrived: Promise<void>;
  /** Keep the picture under the live book as the page makes room for its words. */
  fit(): void;
  putBack(animate: boolean): Promise<void>;
  clear(): void;
}

const settled = (animations: Animation[]) =>
  Promise.all(animations.map((animation) => animation.finished)).then(
    () => undefined,
    () => undefined,
  );

/**
 * On a phone, a book leaves the shelf as the very picture that stood there and is carried to
 * where it is held, so nothing waits for the live one that takes its place.
 */
export function liftCover(
  { cover, canvas, anchor }: { cover: HTMLImageElement; canvas: HTMLElement; anchor: HTMLElement },
  slot: HTMLElement,
  profile: AtlasBook["profile"],
): StandingCover {
  let animations: Animation[] = [];
  const place = () => {
    const space = anchor.getBoundingClientRect();
    const held = printInHand(profile, space);
    Object.assign(cover.style, {
      left: `${held.x - space.x}px`,
      top: `${held.y - space.y}px`,
      width: `${held.width}px`,
      height: `${held.height}px`,
    });
    return held;
  };
  /** The picture in the reader's hands, moved to stand in its slot. */
  const inSlot = (held: ReturnType<typeof place>) => {
    const standing = printInSlot(slot.getBoundingClientRect());
    return `translate(${standing.x - held.x}px, ${standing.y - held.y}px) scale(${standing.width / held.width})`;
  };
  animations = [cover.animate([{ transform: inSlot(place()) }, { transform: "none" }], { ...LIFT, fill: "backwards" })];
  return {
    arrived: settled(animations),
    fit() {
      place();
    },
    async putBack(animate) {
      const from = getComputedStyle(cover).transform;
      const live = canvas.childElementCount > 0;
      for (const animation of animations) animation.cancel();
      if (!animate) return;
      const held = place();
      const path = [{ transform: from }, { transform: inSlot(held) }];
      const timing = { ...RETURN, fill: "forwards" } as const;
      animations = [cover.animate(path, timing)];
      if (live) {
        const frame = canvas.getBoundingClientRect();
        canvas.style.transformOrigin = `${held.x - frame.x}px ${held.y - frame.y}px`;
        animations.push(
          canvas.animate(path, timing),
          canvas.animate([{ opacity: 1 }, { opacity: 0 }], { delay: SWAP / 2, duration: SWAP, fill: "forwards" }),
          cover.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SWAP }),
        );
      }
      await settled(animations);
    },
    clear() {
      for (const animation of animations) animation.cancel();
      cover.removeAttribute("style");
      canvas.style.transformOrigin = "";
    },
  };
}
