import { advanceBrushPath, type BrushPoint, type BrushSegment } from "@bradenm/portrait-dots/brush-path";

const MAX_QUEUED_POINTS = 65;
const MAX_QUEUED_STROKES = 4;
const CLICK_TRAVEL = 6;
const TOUCH_MOVE_TRAVEL = 8;
/** A long hop is a pointer that came back, not one that moved. */
const LONGEST_TRAVEL = 60;
/** Holding shrinks the brush, and letting go kicks it briefly wider: a pulse through the dots. */
const PRESSED = 0.78;
const RELEASE_KICK = 0.18;

/** What the brush does in one frame. */
interface BrushFrame {
  readonly segments: readonly BrushSegment[];
  /** Its size, where 1 is at rest. */
  readonly scale: number;
  /** Whether it leaves the paper at the end. */
  readonly lifts: boolean;
}

export interface PortraitBrush {
  take: (seconds: number) => BrushFrame;
  /** Whether there is still something to draw. A brush that only rests on the paper is not busy. */
  isBusy: () => boolean;
  isResting: () => boolean;
  /** A touch that began before anything was listening. */
  adoptTouch: (x: number, y: number) => void;
  clear: () => void;
}

interface BrushListeners {
  /** Whether there are live dots to part. Until then the pointer is only followed. */
  readonly isLive: () => boolean;
  readonly toStage: (x: number, y: number) => BrushPoint;
  readonly onTravel: (pixels: number) => void;
  readonly onStir: () => void;
  readonly onClick: (at: BrushPoint | undefined) => void;
}

/** Turns a mouse, a pen or a sideways swipe over the portrait into strokes of a brush through its dots. */
export function createPortraitBrush(
  surface: HTMLElement,
  { isLive, onClick, onStir, onTravel, toStage }: BrushListeners,
  signal: AbortSignal,
): PortraitBrush {
  let points: BrushPoint[] = [];
  // A stroke that has left the paper is finished on its own, so that the next does not start from its end.
  let finished: BrushPoint[][] = [];
  let resting: BrushPoint | undefined;
  let lastPoint: BrushPoint | undefined;
  let lastPointer: BrushPoint | undefined;
  let pressedAt: BrushPoint | undefined;
  let touch: "undecided" | "brushing" | "scrolling" | undefined;
  let dragged = false;
  let lifted = false;
  let scale = 1;
  let scaleTarget = 1;
  let kick = 0;

  const listen = <Name extends keyof HTMLElementEventMap>(
    name: Name,
    listener: (event: HTMLElementEventMap[Name]) => void,
    passive = true,
  ) => {
    surface.addEventListener(name, listener, { passive, signal });
  };
  const touchDown = (at: BrushPoint) => {
    resting = at;
    lastPoint = at;
    points.push(at);
  };
  const leavePaper = () => {
    if (points.length > 0) {
      if (finished.length === MAX_QUEUED_STROKES) finished.shift();
      finished.push(points);
      points = [];
    } else if (finished.length === 0) lifted = true;
    resting = undefined;
    lastPoint = undefined;
    lastPointer = undefined;
  };
  const strays = (x: number, y: number) =>
    pressedAt !== undefined && Math.hypot(x - pressedAt[0], y - pressedAt[1]) > CLICK_TRAVEL;

  /** Whether a moving finger is brushing. Only a sideways swipe is: the rest belongs to the page's own scrolling. */
  function brushes(event: PointerEvent) {
    if (event.pointerType !== "touch" || touch === "brushing") return true;
    if (touch !== "undecided" || !pressedAt) return false;
    const across = Math.abs(event.clientX - pressedAt[0]);
    const down = Math.abs(event.clientY - pressedAt[1]);
    if (Math.max(across, down) < TOUCH_MOVE_TRAVEL) return false;
    touch = across > down ? "brushing" : "scrolling";
    if (touch === "scrolling") return false;
    if (isLive()) {
      scaleTarget = PRESSED;
      lastPointer = pressedAt;
      touchDown(toStage(...pressedAt));
    }
    return true;
  }

  listen("pointermove", (event) => {
    if (!event.isPrimary) return;
    dragged ||= strays(event.clientX, event.clientY);
    if (!brushes(event)) return;
    if (!isLive()) {
      // Queuing the approach would sweep the whole of it through the dots in their first frame.
      lastPointer = [event.clientX, event.clientY];
      return;
    }
    const samples = event.getCoalescedEvents?.() ?? [];
    for (const { clientX, clientY } of samples.length > 0 ? samples : [event]) {
      if (lastPointer) {
        onTravel(Math.min(LONGEST_TRAVEL, Math.hypot(clientX - lastPointer[0], clientY - lastPointer[1])));
      }
      lastPointer = [clientX, clientY];
      if (points.length === 0 && lastPoint) points.push(lastPoint);
      touchDown(toStage(clientX, clientY));
    }
    // Under a flood of input keep the latest bends rather than joining distant ones with a straight line.
    if (points.length > MAX_QUEUED_POINTS) points = points.slice(-MAX_QUEUED_POINTS);
    onStir();
  });
  listen("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    pressedAt = [event.clientX, event.clientY];
    dragged = false;
    touch = event.pointerType === "touch" ? "undecided" : undefined;
    if (touch || !isLive()) return;
    scaleTarget = PRESSED;
    touchDown(toStage(event.clientX, event.clientY));
    onStir();
  });
  const release = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    const cancelled = event.type === "pointercancel";
    dragged ||= cancelled || strays(event.clientX, event.clientY);
    pressedAt = undefined;
    const wasBrushing = event.pointerType !== "touch" || touch === "brushing";
    touch = undefined;
    // A tap or a scroll never touched the dots, so there is nothing to let go of.
    if (!wasBrushing) return;
    kick = scaleTarget === 1 ? 0 : RELEASE_KICK;
    scaleTarget = 1;
    if (cancelled) points = [];
    if (cancelled || event.pointerType === "touch") leavePaper();
    onStir();
  };
  listen("pointerup", release);
  listen("pointercancel", release);
  listen("pointerleave", (event) => {
    if (event.pointerType === "touch") return;
    leavePaper();
    scaleTarget = 1;
    onStir();
  });
  listen("click", (event) => {
    if (event.button === 0 && !dragged) onClick(event.detail > 0 ? toStage(event.clientX, event.clientY) : undefined);
  });
  listen(
    "keydown",
    (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onClick(undefined);
    },
    false,
  );

  return {
    take(seconds) {
      scale += (scaleTarget - scale) * (1 - Math.exp(-seconds * 18));
      kick *= Math.exp(-seconds * 7);
      const [oldest] = finished;
      const path = oldest ?? (points.length > 0 ? points : resting ? [resting] : []);
      const { remainingPoints, segments } = advanceBrushPath(path);
      const lifts = lifted || (oldest !== undefined && remainingPoints.length === 0);
      lifted = false;
      if (!oldest) points = remainingPoints;
      else if (remainingPoints.length > 0) finished[0] = remainingPoints;
      else finished.shift();
      return { segments, scale: scale + kick, lifts };
    },
    isBusy: () => points.length > 0 || finished.length > 0 || lifted || Math.abs(scaleTarget - scale) + kick > 0.004,
    isResting: () => resting !== undefined,
    adoptTouch(x, y) {
      pressedAt = [x, y];
      touch = "undecided";
    },
    clear() {
      points = [];
      finished = [];
      resting = lastPoint = lastPointer = pressedAt = undefined;
      touch = undefined;
      scale = scaleTarget = 1;
      kick = 0;
      lifted = true;
    },
  };
}
