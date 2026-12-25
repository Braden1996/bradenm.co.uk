/*
 * One room gives way to the other: the old one steps aside and fades while the new one slides
 * into its place. Only opacity and transform move, so the browser can run it without this page's
 * scripts, and work that happens to land mid-way cannot make it stutter.
 */

const LEAVE_MS = 110;
/** A short head start, so that two pages of writing are never read through each other. */
const ARRIVE_DELAY_MS = 40;
const ARRIVE_MS = 280;
/** How far a room travels, in pixels. A larger screen only fades: its shelf fills the window and stays put. */
const TRAVEL = 28;
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
/** A room still being fetched is worth waiting for this long before the page shows that it heard. */
const WAIT_DELAY_MS = 60;
const WAIT_MS = 320;
const WAIT_OPACITY = 0.4;

const phone = window.matchMedia("(max-width: 760px)");

/** Where a room is at this moment, so an interrupted move carries on from there. */
function pose(room: HTMLElement) {
  const { opacity, transform } = getComputedStyle(room);
  return { opacity, transform };
}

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

/**
 * @param swap makes the new room the page's own and leaves the old one lying over it.
 * @param direction 1 when the new room comes from the right, as its tab does; -1 from the left.
 */
export function glideRooms(
  {
    leaving,
    arriving,
    direction,
    swap,
  }: Record<"leaving" | "arriving", HTMLElement> & {
    direction: 1 | -1;
    swap: () => void;
  },
  finished: () => void,
): Glide {
  const travel = phone.matches ? TRAVEL * direction : 0;
  const from = pose(leaving);
  // Half-way through a change of mind the room coming back is still on the page.
  const returning = arriving.getAnimations().length > 0 ? pose(arriving) : undefined;
  const { top } = leaving.getBoundingClientRect();
  swap();
  stop(leaving);
  stop(arriving);
  // The page has gone back to its top. Hold the old room where the reader last saw it. Written as
  // a plain property: a custom one is inherited, and would restyle every book on the shelf.
  leaving.style.top = "0px";
  const shift = top - leaving.getBoundingClientRect().top;
  leaving.style.top = `${shift}px`;

  const leave = leaving.animate([from, { opacity: 0, transform: `translateX(${-travel / 2}px)` }], {
    duration: LEAVE_MS,
    easing: "ease-out",
    fill: "forwards",
  });
  const arrive = arriving.animate(
    [returning ?? { opacity: 0, transform: `translateX(${travel}px)` }, { opacity: 1, transform: "none" }],
    { delay: ARRIVE_DELAY_MS, duration: ARRIVE_MS, easing: EASE_OUT, fill: "backwards" },
  );
  let rest: () => void;
  const done = new Promise<void>((resolve) => {
    rest = resolve;
  });
  const cancel = () => {
    arrive.removeEventListener("finish", finish);
    leave.cancel();
    arrive.cancel();
    leaving.style.removeProperty("top");
    rest();
  };
  const finish = () => {
    cancel();
    finished();
  };
  arrive.addEventListener("finish", finish);
  return { cancel, done };
}
