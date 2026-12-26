import type { Story } from "@bradenm/portrait-dots/story";
import { smoothstep } from "@bradenm/portrait-dots/story-pose";

/** How far a pointer travels for a second of the story, how quickly the arm answers it and how far it may lag. */
const PIXELS_PER_SECOND = 357;
const RESPONSE_SECONDS = 0.045;
const LONGEST_LAG = 0.126;
const SETTLED = 0.0001;
/** The spoon goes down for good this long before the arm is back at the cup. */
const LAST_DESCENT = 0.55;
const GONE_SECONDS = 5.6;
const REFILL_SECONDS = 1.7;
const HOME_SECONDS = 0.9;
/** Servings a second, so that a scoop is lifted out rather than cut. */
const SCOOPING = 4.5;

type Act = "eating" | "gone" | "refilling";

/** What is left of the meal at one moment, as the renderer draws it. */
interface MealMoment {
  readonly time: number;
  readonly eaten: number;
  readonly spoonGone: number;
  readonly sad: number;
}

export interface PortraitMeal {
  /** The pointer moved this many pixels. Only that moves the arm. */
  travel: (pixels: number) => void;
  step: (seconds: number) => MealMoment;
  /** Swings the arm back to its first pose, with a full cup. */
  startAgain: () => void;
  isMoving: () => boolean;
}

/** The meal in order: scoop by scoop until the cup is empty, a sad moment without a spoon, then a full cup again. */
export function createPortraitMeal({ length, servings, start }: Story): PortraitMeal {
  const end = (servings + 1) * length - LAST_DESCENT;
  let act: Act = "eating";
  let time = start;
  let ahead = 0;
  let sinceAct = 0;
  let shown = 0;
  let home: { readonly from: number; readonly by: number; age: number } | undefined;

  const begin = (next: Act) => {
    act = next;
    sinceAct = 0;
    ahead = 0;
  };

  function eat(seconds: number) {
    const taken = ahead < SETTLED ? ahead : ahead * (1 - Math.exp(-seconds / RESPONSE_SECONDS));
    ahead -= taken;
    time += taken;
    if (time < end) return;
    time = end;
    begin("gone");
  }

  function swingHome(swing: NonNullable<typeof home>, seconds: number) {
    ahead = 0;
    swing.age = Math.min(1, swing.age + seconds / HOME_SECONDS);
    time = swing.from + swing.by * (1 - (1 - swing.age) ** 3);
    if (swing.age < 1) return;
    home = undefined;
    time = start;
  }

  function wait(seconds: number) {
    ahead = 0;
    sinceAct += seconds;
    if (act === "gone" && sinceAct > GONE_SECONDS) begin("refilling");
    else if (act === "refilling" && sinceAct > REFILL_SECONDS) {
      begin("eating");
      time = length - LAST_DESCENT;
    }
  }

  /** Each trip down to the cup takes one scoop out of it. */
  function eaten() {
    if (home) return 0;
    if (act === "gone") return servings;
    if (act === "refilling") return servings * (1 - smoothstep(0, 1.5, sinceAct));
    const trips = Math.floor(time / length);
    const dip = Math.min(1, Math.max(0, ((time % length) - 0.05) / 0.4));
    return Math.min(servings, Math.max(0, trips + dip - 1));
  }

  return {
    travel(pixels) {
      if (Number.isFinite(pixels) && pixels > 0) ahead = Math.min(LONGEST_LAG, ahead + pixels / PIXELS_PER_SECOND);
    },
    step(seconds) {
      if (home) swingHome(home, seconds);
      else if (act === "eating") eat(seconds);
      else wait(seconds);
      const most = seconds * SCOOPING;
      shown += Math.min(most, Math.max(-most, eaten() - shown));
      return {
        time,
        eaten: shown,
        spoonGone:
          act === "gone"
            ? Math.min(1, sinceAct / 1.2)
            : act === "refilling"
              ? 1 - Math.min(1, Math.max(0, sinceAct - 0.5) / 1.1)
              : 0,
        sad: act === "gone" ? smoothstep(0.7, 1.8, sinceAct) : act === "refilling" ? 1 - smoothstep(0, 1, sinceAct) : 0,
      };
    },
    startAgain() {
      const from = time % length;
      const forward = (start - from + length) % length;
      begin("eating");
      home = { from, by: forward > length / 2 ? forward - length : forward, age: 0 };
    },
    isMoving: () => home !== undefined || act !== "eating" || ahead > 0 || Math.abs(eaten() - shown) > SETTLED,
  };
}
