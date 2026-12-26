import { detach } from "@bradenm/browser-kit/detach";

/*
 * One room gives way to the other: the old one fades and the new one comes up in its place. Neither
 * moves, so nothing a reader is looking at shifts. Only opacity changes, so the browser can run it
 * without this page's scripts, and work that happens to land mid-way cannot make it stutter.
 */

const LEAVE_MS = 110;
/** A short head start, so that two pages of writing are never read through each other. */
const ARRIVE_DELAY_MS = 40;
const ARRIVE_MS = 280;
/** With the portrait's dots standing in for its picture, a room can go more gently. */
const LEAVE_TO_DOTS_MS = 200;
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
/** A room still being fetched is worth waiting for this long before the page shows that it heard. */
const WAIT_DELAY_MS = 30;
const WAIT_MS = 260;
const WAIT_OPACITY = 0.4;

/** How far along a room is at this moment, so an interrupted change carries on from there. */
const shade = (room: HTMLElement) => ({ opacity: getComputedStyle(room).opacity });

function stop(room: HTMLElement) {
  for (const animation of room.getAnimations()) animation.cancel();
}

/** Let the current room pale while its replacement is on the way. Returns the way to undo that. */
export function paleRoom(room: HTMLElement): () => void {
  const animation = room.animate([{ opacity: WAIT_OPACITY }], {
    delay: WAIT_DELAY_MS,
    duration: WAIT_MS,
    easing: "ease-out",
    fill: "forwards",
  });
  return () => {
    animation.cancel();
  };
}

export interface Glide {
  /** Settles once the rooms are at rest, however that came about. */
  done: Promise<void>;
  /** Leave both rooms exactly as the page's own styles have them. */
  cancel: () => void;
}

export interface GlidingRooms {
  leaving: HTMLElement;
  arriving: HTMLElement;
  /** Makes the new room the page's own and leaves the old one lying over it. */
  swap: () => void;
  /**
   * The portrait's dots are crossing too, and settle this once they stand in for the old room's picture.
   * Until then that room stays. They bring the new one's print up themselves.
   */
  dotsInPlace?: Promise<void> | undefined;
}

export function glideRooms({ arriving, dotsInPlace, leaving, swap }: GlidingRooms, finished: () => void): Glide {
  const from = shade(leaving);
  // Half-way through a change of mind the room coming back is still on the page.
  const returning = arriving.getAnimations().length > 0 ? shade(arriving) : undefined;
  const { height, top } = leaving.getBoundingClientRect();
  swap();
  stop(leaving);
  stop(arriving);
  // The page has gone back to its top. Hold the old room where the reader last saw it. Written as
  // plain properties: a custom one is inherited, and would restyle every book on the shelf.
  leaving.style.top = "0px";
  const shift = top - leaving.getBoundingClientRect().top;
  leaving.style.top = `${shift}px`;
  // The letter shares its height out between the drawing and the writing, so it must not be given another.
  if (leaving.dataset["aboutRoom"] === "letter") leaving.style.height = `${height}px`;

  const leave = leaving.animate([from, { opacity: 0 }], {
    duration: dotsInPlace ? LEAVE_TO_DOTS_MS : LEAVE_MS,
    easing: "ease-out",
    fill: "both",
  });
  const arrive = arriving.animate([returning ?? { opacity: dotsInPlace ? 1 : 0 }, { opacity: 1 }], {
    delay: ARRIVE_DELAY_MS,
    duration: ARRIVE_MS,
    easing: EASE_OUT,
    fill: "backwards",
  });
  let rest: () => void;
  const done = new Promise<void>((resolve) => {
    rest = resolve;
  });
  let over = false;
  const cancel = () => {
    over = true;
    arrive.removeEventListener("finish", finish);
    leave.cancel();
    arrive.cancel();
    leaving.style.removeProperty("top");
    leaving.style.removeProperty("height");
    rest();
  };
  const finish = () => {
    cancel();
    finished();
  };
  arrive.addEventListener("finish", finish);
  if (dotsInPlace) {
    leave.pause();
    arrive.pause();
    detach(
      dotsInPlace.then(() => {
        if (over) return undefined;
        leave.play();
        arrive.play();
        return undefined;
      }),
    );
  }
  return { cancel, done };
}
