import { clamp } from "@bradenm/maths/clamp";

import { ARROW_CELLS, ARROW_DAB_LENGTH, TRAIL_CELLS } from "./career-note-dabs";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}
interface Point {
  x: number;
  y: number;
}
interface Step extends Point {
  /** Distance travelled from the word. */
  distance: number;
}

export interface CareerNoteConnectorInput {
  placement: "left" | "right";
  noteRect: Rect;
  /** The heading's painted underline: its centre line, and the end that faces the letter. */
  heading: Point;
  /** Anything beside the heading, such as its dates, that the trail must not cross. */
  headingRects: Rect[];
  triggerRect: Rect;
  /** Centre line of the selected word's painted underline. */
  underlineY: number;
  letterSize: number;
  columnLeft: number;
  columnRight: number;
  /** Text and painted underlines, excluding the selected link and its punctuation. */
  textRects: Rect[];
}

interface CareerNoteDab extends Point {
  /** Radians; a dab points along its own travel. */
  angle: number;
  scale: number;
  /** Position in the painted sheet. */
  cell: number;
}

interface CareerNoteConnector {
  /** In the order they are laid, from the word to the note. */
  trail: CareerNoteDab[];
  /** Two touches whose wet ends meet at the tip. */
  arrowhead: CareerNoteDab[];
  tip: Point;
}

const DAB_SPACING = 14.2;
// The last dab's centre stops this far short of the tip, clear of the arrowhead.
const ARROW_CLEARANCE = 16;
const HEADING_GAP = 5;
// A dab's size beside the words, at the letter's largest size, and in the open margin.
const LANE_SCALE = 0.62;
const MARGIN_SCALE = 0.82;
const LETTER_SIZE = 16.8;
const ARROW_SCALE = 0.82;
const ARROW_ANGLES = [2.55, -2.5] as const;
const PAINT_CLEARANCE = 3;
// How far below its row a trail may run. Any further and it stops reading as the word's own.
const LANE_DROP = 9;
// A bend that falls further than this multiple of its width takes round corners.
const STEEP = 1.25;
// A hand is even but never exact: a hair across the path, and a hair of turn.
const DRIFT = [0, 0.25, -0.2, 0.12, -0.28, 0.18] as const;
const TILT = [0, 0.05, -0.04, 0.06, -0.05, 0.02] as const;

const finite = (value: number, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const eased = (t: number) => t ** 3 * (10 + t * (-15 + 6 * t));

/** A bend that leaves and arrives level: an easy S, or two round corners when the fall is steep. */
function bend(from: Point, to: Point): (t: number) => Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dy) <= Math.abs(dx) * STEEP) {
    return (t) => ({ x: from.x + dx * t, y: from.y + dy * eased(t) });
  }
  const radius = Math.abs(dx) / 2;
  const across = Math.sign(dx) * radius;
  const down = Math.sign(dy) * radius;
  const corner = (Math.PI / 2) * radius;
  const straight = Math.abs(dy) - 2 * radius;
  return (t) => {
    const travelled = t * (2 * corner + straight);
    if (travelled < corner) {
      const turn = travelled / Math.max(radius, 1e-6);
      return { x: from.x + across * Math.sin(turn), y: from.y + down * (1 - Math.cos(turn)) };
    }
    if (travelled <= corner + straight) {
      return { x: from.x + across, y: from.y + down + Math.sign(dy) * (travelled - corner) };
    }
    const turn = (2 * corner + straight - travelled) / Math.max(radius, 1e-6);
    return { x: to.x - across * Math.sin(turn), y: to.y - down * (1 - Math.cos(turn)) };
  };
}

/** Join the points with bends, in steps of about half a pixel. */
function layRoute(points: Point[]): Step[] {
  const steps: Step[] = [];
  for (const [index, to] of points.entries()) {
    const path = bend(points[index - 1] ?? to, to);
    const from = path(0);
    const count = Math.max(1, Math.ceil((Math.abs(to.x - from.x) + 2 * Math.abs(to.y - from.y)) * 2));
    for (let step = index === 0 ? count : 1; step <= count; step += 1) {
      const { x, y } = path(step / count);
      const last = steps.at(-1);
      steps.push({ x, y, distance: last ? last.distance + Math.hypot(x - last.x, y - last.y) : 0 });
    }
  }
  return steps;
}

/**
 * Lay dabs from the selected word to its note's painted heading. When other
 * words occupy the way out, the trail drops to the whitespace below the row
 * and only climbs or falls to the note once it is clear of the letter.
 */
export function createCareerNoteConnector(input: CareerNoteConnectorInput): CareerNoteConnector {
  const { placement } = input;
  const right = placement === "right";
  const direction = right ? 1 : -1;
  const near = (rect: Rect) => (right ? rect.left : rect.left + rect.width);
  const far = (rect: Rect) => (right ? rect.left + rect.width : rect.left);
  const ahead = (x: number, of: number) => (x - of) * direction > 0;

  const trigger = {
    left: finite(input.triggerRect.left),
    top: finite(input.triggerRect.top),
    width: Math.max(0, finite(input.triggerRect.width)),
    height: Math.max(0, finite(input.triggerRect.height)),
  };
  const bottom = trigger.top + trigger.height;
  const edge = far(trigger);
  const underlineY = finite(input.underlineY, bottom);
  const noteEdge = finite(near(input.noteRect), edge);
  const headingY = finite(input.heading.y, finite(input.noteRect.top));
  const textRects = input.textRects.filter(
    (rect) =>
      [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0,
  );

  const beside = textRects.filter(
    (rect) => rect.top < bottom && rect.top + rect.height > trigger.top && ahead(far(rect), edge),
  );
  const detour = beside.length > 0;
  const rowBottom = Math.max(bottom, ...beside.map((rect) => rect.top + rect.height));
  const nextRowTop = Math.min(
    ...textRects.flatMap((rect) => (rect.top >= rowBottom && ahead(far(rect), edge) ? [rect.top] : [])),
  );
  const laneY = detour ? rowBottom + Math.min(LANE_DROP, (nextRowTop - rowBottom) / 2) : underlineY;

  // Dates that wrap under a long heading stand where the trail would run, so it stops at the note's edge.
  const blocked = input.headingRects.some(
    (rect) =>
      rect.top < headingY + PAINT_CLEARANCE &&
      rect.top + rect.height > headingY - PAINT_CLEARANCE &&
      ahead(far(rect), noteEdge) &&
      ahead(input.heading.x, near(rect)),
  );
  const underlineEnd = blocked ? noteEdge : finite(input.heading.x, noteEdge);
  const tip: Point = { x: underlineEnd - direction * HEADING_GAP, y: headingY };
  const landing = ahead(noteEdge - direction * HEADING_GAP, tip.x) ? tip.x : noteEdge - direction * HEADING_GAP;

  // Turn towards the note as soon as the rows it has to pass have ended, not at the column's nominal edge.
  const columnEdge = finite(right ? input.columnRight : input.columnLeft, edge);
  const band = [Math.min(laneY, headingY) - PAINT_CLEARANCE, Math.max(laneY, headingY) + PAINT_CLEARANCE] as const;
  const passed = textRects.flatMap((rect) =>
    rect.top < band[1] && rect.top + rect.height > band[0] ? [far(rect) + direction * 12] : [],
  );
  const start = detour ? edge - direction * Math.min(22, trigger.width / 2) : edge;
  const settled = edge + direction * (detour ? 10 : 12);
  const furthest = right ? Math.max(settled, ...passed) : Math.min(settled, ...passed);
  const limit = columnEdge + direction * 12;
  const rail = clamp(ahead(furthest, limit) ? limit : furthest, Math.min(start, landing), Math.max(start, landing));
  const lane = clamp(settled, Math.min(start, rail), Math.max(start, rail));

  const route = layRoute([
    { x: start, y: underlineY },
    { x: lane, y: laneY },
    { x: rail, y: laneY },
    { x: landing, y: headingY },
    tip,
  ]);
  const length = route.at(-1)?.distance ?? 0;
  const at = (distance: number): Step =>
    route.find((step) => step.distance >= distance) ?? route.at(-1) ?? { ...tip, distance: 0 };
  const angleAt = (distance: number) => {
    const from = at(Math.max(0, distance - 1.5));
    const to = at(Math.min(length, distance + 1.5));
    return from.distance === to.distance ? (right ? 0 : Math.PI) : Math.atan2(to.y - from.y, to.x - from.x);
  };

  const first = route.find((step) => (step.x - edge) * direction >= 6)?.distance ?? length;
  const railDistance = route.find((step) => (step.x - rail) * direction >= 0)?.distance ?? length;
  const last = length - ARROW_CLEARANCE;
  // A whole number of dabs, so the rhythm never ends on a half step.
  const count = last < first ? 0 : Math.max(1, Math.round((last - first) / DAB_SPACING)) + 1;
  const laneScale = LANE_SCALE * Math.min(1, finite(input.letterSize, LETTER_SIZE) / LETTER_SIZE);

  const trail = Array.from({ length: count }, (_, index): CareerNoteDab => {
    const share = index / (count - 1);
    const distance = first + (last - first) * share;
    const point = at(distance);
    const angle = angleAt(distance);
    const drift = DRIFT[index % DRIFT.length] ?? 0;
    const sheetShare = right ? share : 1 - share;
    return {
      x: point.x - Math.sin(angle) * drift,
      y: point.y + Math.cos(angle) * drift,
      angle: angle + (TILT[index % TILT.length] ?? 0),
      scale: laneScale + (MARGIN_SCALE - laneScale) * eased(clamp((distance - railDistance) / 50, 0, 1)),
      cell: Math.round(sheetShare * (TRAIL_CELLS - 1)),
    };
  });
  const heading = angleAt(length);
  const arrowhead = ARROW_ANGLES.map((wing, index): CareerNoteDab => {
    const angle = heading + wing;
    const reach = (ARROW_DAB_LENGTH / 2 - 1) * ARROW_SCALE;
    return {
      x: tip.x + Math.cos(angle) * reach,
      y: tip.y + Math.sin(angle) * reach,
      angle,
      scale: ARROW_SCALE,
      cell: ARROW_CELLS[placement] + index,
    };
  });

  return { trail, arrowhead, tip };
}
