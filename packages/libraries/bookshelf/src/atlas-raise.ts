import { ATLAS, type AtlasBook } from "./atlas-layout";

/** How far a book is picked up off the table, in world units, and how much nearer that brings it. */
const LIFT = 0.42;
const NEARER = 0.07;
/** Close up, the same small movement on screen is enough. This is the most it rises, in pixels. */
const HIGHEST = 13;
const liftAt = (unit: number) => Math.min(LIFT, HIGHEST / unit);

/** Springs, as a natural frequency and a damping ratio: up with a little life, down without a bounce. */
const UP = { speed: 15, damping: 0.72 };
const DOWN = { speed: 17, damping: 1 };
const SUBSTEP = 1 / 240;
const SETTLED = 0.002;

interface Raised {
  id: string;
  /** 0 on the table, 1 picked up. */
  height: number;
  speed: number;
  /** How high it was when another book took its place. Null while it is the one being pointed at. */
  leftAt: number | null;
}

/**
 * The books being picked up and put down as a pointer crosses the shelf. One is in `front`.
 * Those it replaced sink back behind it, fading into the shelf as they land.
 */
export class AtlasRaise {
  private front: Raised | null = null;
  private wanted = false;
  private behind: Raised[] = [];

  get empty(): boolean {
    return !this.front && this.behind.length === 0;
  }
  get frontId(): string | null {
    return this.front?.id ?? null;
  }
  /** Every raised book, furthest back first, and how solid each still is. */
  get books(): { id: string; solid: number }[] {
    const books = this.behind.map((book) => ({
      id: book.id,
      solid: Math.min(1, Math.max(0, book.height / Math.max(SETTLED, book.leftAt ?? 1))),
    }));
    return this.front ? [...books, { id: this.front.id, solid: 1 }] : books;
  }
  /** Pick up this book, putting down any other. Null puts down whatever is raised. */
  choose(id: string | null): void {
    this.wanted = id !== null;
    if (id === null || this.front?.id === id) return;
    const returning = this.behind.find((book) => book.id === id);
    this.behind = this.behind.filter((book) => book !== returning);
    if (this.front) this.behind.push({ ...this.front, leftAt: this.front.height });
    this.front = returning ? { ...returning, leftAt: null } : { id, height: 0, speed: 0, leftAt: null };
  }
  clear(): void {
    this.front = null;
    this.behind = [];
  }
  /** Move on by some milliseconds. True while anything is still moving. */
  step(milliseconds: number): boolean {
    let moving = this.behind.length > 0;
    for (const book of this.behind) advance(book, 0, milliseconds);
    this.behind = this.behind.filter((book) => book.height > SETTLED);
    if (this.front) {
      const goal = this.wanted ? 1 : 0;
      advance(this.front, goal, milliseconds);
      if (!this.wanted && this.front.height <= SETTLED) {
        this.front = null;
        return true;
      }
      if (Math.abs(this.front.height - goal) > SETTLED || Math.abs(this.front.speed) > SETTLED) moving = true;
      else this.front.height = goal;
    }
    return moving;
  }
  /** What being raised does to a book lying at `rotation`, `unit` pixels to a world unit. Null on the table. */
  pose(id: string, rotation: number, unit: number): { lift: number; scale: number; rotation: number } | null {
    const book = this.front?.id === id ? this.front : this.behind.find((other) => other.id === id);
    if (!book) return null;
    return {
      lift: liftAt(unit) * book.height,
      scale: 1 + NEARER * book.height,
      rotation: rotation * (1 - book.height),
    };
  }
}

function advance(book: Raised, goal: number, milliseconds: number) {
  const { speed, damping } = goal ? UP : DOWN;
  for (let left = milliseconds / 1000; left > 1e-9; left -= SUBSTEP) {
    const step = Math.min(SUBSTEP, left);
    book.speed += ((goal - book.height) * speed * speed - 2 * damping * speed * book.speed) * step;
    book.height += book.speed * step;
  }
  // The table is solid.
  if (goal === 0 && book.height < 0) book.height = 0;
}

/** Where a raised book is seen, given the middle of its footprint and the pixels in a world unit. */
export function raisedBounds(
  middle: { x: number; y: number },
  { width, height, depth }: Pick<AtlasBook["profile"], "width" | "height" | "depth">,
  unit: number,
): { x: number; y: number; width: number; height: number } {
  const scale = unit * (1 + NEARER);
  const near = middle.y - liftAt(unit) * unit * Math.cos(ATLAS.pitch) + (height / 2) * Math.sin(ATLAS.pitch) * scale;
  const tall = (height * Math.sin(ATLAS.pitch) + depth * Math.cos(ATLAS.pitch)) * scale;
  return { x: middle.x - (width * scale) / 2, y: near - tall, width: width * scale, height: tall };
}
