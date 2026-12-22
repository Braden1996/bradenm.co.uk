import { BufferAttribute, BufferGeometry } from "three";

import type { AtlasBook } from "@bradenm/bookshelf/atlas-layout";

type Profile = AtlasBook["profile"];

/** A corner of a book's cross-section, looking along its spine. `shade` darkens where light cannot reach. */
interface Corner {
  x: number;
  y: number;
  shade: number;
}

interface Surface {
  position: number[];
  normal: number[];
  uv: number[];
  color: number[];
}

/** Corners sharper than this stay creased; gentler ones are shaded as one curve. */
const CREASE = Math.cos((38 * Math.PI) / 180);

const corner = (x: number, y: number, shade = 1): Corner => ({ x, y, shade });
const surface = (): Surface => ({ position: [], normal: [], uv: [], color: [] });

function vertex(
  target: Surface,
  at: [number, number, number],
  facing: [number, number, number],
  uv: [number, number],
  shade: number,
) {
  target.position.push(...at);
  target.normal.push(...facing);
  target.uv.push(...uv);
  target.color.push(shade, shade, shade);
}

/** Draw a path of corners out along the spine, from `near` to `far`. */
function extrude(
  target: Surface,
  path: Corner[],
  near: number,
  far: number,
  uv: (at: Corner, along: number) => [number, number],
) {
  const facing = path.slice(1).map((end, index) => {
    const start = path[index] ?? end;
    const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
    // Paths run with the solid on their right-hand side.
    return { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
  });
  const blend = (index: number, own: { x: number; y: number }): [number, number, number] => {
    const other = facing[index];
    if (!other || other.x * own.x + other.y * own.y < CREASE) return [own.x, own.y, 0];
    const length = Math.hypot(own.x + other.x, own.y + other.y);
    return [(own.x + other.x) / length, (own.y + other.y) / length, 0];
  };
  for (const [index, own] of facing.entries()) {
    const start = path[index];
    const end = path[index + 1];
    if (!start || !end) continue;
    const before = blend(index - 1, own);
    const after = blend(index + 1, own);
    const put = (at: Corner, normal: [number, number, number], along: number) =>
      vertex(target, [at.x, at.y, along], normal, uv(at, along), at.shade);
    put(start, before, near);
    put(start, before, far);
    put(end, after, far);
    put(start, before, near);
    put(end, after, far);
    put(end, after, near);
  }
}

/** Close the end of a sheet of board: the thin edge between its outer and inner faces. */
function cap(target: Surface, outer: Corner[], inner: Corner[], along: number, facing: 1 | -1) {
  for (let index = 0; index + 1 < outer.length; index++) {
    const a = outer[index];
    const b = outer[index + 1];
    const c = inner[index + 1];
    const d = inner[index];
    if (!a || !b || !c || !d) continue;
    const ring = facing === 1 ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const at of ring) vertex(target, [at.x, at.y, along], [0, 0, facing], [0, 0], 1);
  }
}

function geometry(source: Surface): BufferGeometry {
  const result = new BufferGeometry();
  result.setAttribute("position", new BufferAttribute(new Float32Array(source.position), 3));
  result.setAttribute("normal", new BufferAttribute(new Float32Array(source.normal), 3));
  result.setAttribute("uv", new BufferAttribute(new Float32Array(source.uv), 2));
  result.setAttribute("color", new BufferAttribute(new Float32Array(source.color), 3));
  return result;
}

const smooth = (value: number) => {
  const at = Math.min(1, Math.max(0, value));
  return at * at * (3 - 2 * at);
};

export interface AtlasBinding {
  /** Boards, spine and every edge the artwork does not reach. */
  boards: BufferGeometry;
  /** The curved strip across the spine, addressed 0–1 for its lettering. */
  spine: BufferGeometry;
  /** The front cover, following the hinge, addressed 0–1 across the artwork. */
  face: BufferGeometry;
  pages: BufferGeometry;
}

/**
 * A book as it is bound. Hardbacks have boards that overhang the pages, a rounded
 * spine and a deep French groove; paperbacks are cut flush with a tight square
 * spine, a soft reading crease and a cover that no longer lies quite flat.
 */
export function bindBook(profile: Profile, square: boolean): AtlasBinding {
  const { width, height, depth, hardback, seed } = profile;
  const left = -width / 2;
  const right = width / 2;
  const end = height / 2;
  const thickness = hardback ? 0.036 : 0.012;
  const bulge = hardback ? Math.min(0.1, depth * 0.3) : 0.018;
  const shoulder = left + bulge;
  const worn = ((seed >>> 5) & 255) / 255;
  const lift = hardback ? 0.004 : 0.012 + worn * 0.042;
  const groove = hardback
    ? { at: shoulder + 0.085, reach: 0.075, deep: 0.026, shade: 0.7 }
    : { at: shoulder + 0.15, reach: 0.035, deep: 0.005 + worn * 0.005, shade: 0.86 };

  // The front cover, from the spine's shoulder to the fore-edge.
  const steps = 22;
  const front: Corner[] = [];
  for (let index = 0; index <= steps; index++) {
    // Crowd the corners into the hinge, where all the curvature is.
    const progress = index / steps;
    const x = shoulder + (right - shoulder) * (0.35 * progress + 0.65 * progress ** 3);
    const dip = 1 - smooth(Math.abs(x - groove.at) / groove.reach);
    const open = smooth((x - groove.at) / (right - groove.at)) ** 2;
    front.push(corner(x, depth - groove.deep * dip + lift * open, 1 - (1 - groove.shade) * dip));
  }
  const fore = front.at(-1) ?? corner(right, depth);

  // Round the spine from the back board up to the front one.
  const round = 12;
  const spinePath: Corner[] = [];
  for (let index = 0; index <= round; index++) {
    const angle = Math.PI * (index / round);
    const y = hardback ? depth * (0.5 - 0.5 * Math.cos(angle)) : depth * (index / round);
    const belly = hardback ? Math.sin(angle) : Math.min(1, Math.min(index, round - index) / 2);
    spinePath.push(corner(shoulder - bulge * belly, y));
  }
  const back = [corner(right, 0), corner(shoulder, 0)];
  const outer = [corner(right, 0), ...spinePath, ...front.slice(1)];
  const middle = depth / 2;
  const inner = outer.map((at, index) => {
    const before = outer[index - 1] ?? at;
    const after = outer[index + 1] ?? at;
    const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
    return corner(
      at.x + ((after.y - before.y) / length) * thickness,
      at.y - ((after.x - before.x) / length) * thickness,
      at.y > middle ? 0.62 : 0.5,
    );
  });

  const boards = surface();
  const spine = surface();
  const face = surface();
  const plain = (at: Corner, along: number): [number, number] => [at.x, along];
  extrude(boards, back, -end, end, plain);
  extrude(boards, [corner(fore.x, fore.y), corner(right, fore.y - thickness)], -end, end, plain);
  extrude(boards, [corner(right, thickness), corner(right, 0)], -end, end, plain);
  extrude(boards, inner.toReversed(), -end, end, plain);
  cap(boards, outer, inner, end, 1);
  cap(boards, outer, inner, -end, -1);
  extrude(spine, spinePath, -end, end, (at, along) => [at.y / depth, 0.5 - along / height]);

  // A square jacket keeps its proportions and leaves plain board above and below.
  const reach = square ? Math.min(end, (right - shoulder) / 2) : end;
  if (square) extrude(boards, front, -end, end, plain);
  const raised = square ? front.map((at) => corner(at.x, at.y + 0.003, at.shade)) : front;
  extrude(face, raised, -reach, reach, (at, along) => [
    (at.x - shoulder) / (right - shoulder),
    0.5 - along / (reach * 2),
  ]);

  // Pages: square to the spine on a paperback, set back under the boards on a hardback.
  const inset = hardback ? 0.05 : 0.004;
  const low = thickness;
  const high = depth - thickness;
  const hollow = hardback ? Math.min(0.045, depth * 0.12) : 0.006;
  const block: Corner[] = [];
  const leaves = 10;
  for (let index = 0; index <= leaves; index++) {
    const at = index / leaves;
    const shade = 0.66 + 0.34 * smooth(Math.min(at, 1 - at) * 5);
    block.push(corner(right - inset - hollow * Math.sin(Math.PI * at), high + (low - high) * at, shade));
  }
  const pages = surface();
  const tail = end - inset;
  extrude(pages, block, -tail, tail, (at, along) => [along * 0.31, at.y / depth]);
  const heart = shoulder + thickness;
  for (const facing of [1, -1] as const) {
    for (let index = 0; index < leaves; index++) {
      const upper = block[index];
      const lower = block[index + 1];
      if (!upper || !lower) continue;
      const near = { ...upper, x: heart };
      const deep = { ...lower, x: heart };
      const ring = facing === 1 ? [upper, near, deep, upper, deep, lower] : [upper, deep, near, upper, lower, deep];
      for (const at of ring)
        vertex(pages, [at.x, at.y, facing * tail], [0, 0, facing], [at.x * 0.31, at.y / depth], at.shade);
    }
  }
  return { boards: geometry(boards), spine: geometry(spine), face: geometry(face), pages: geometry(pages) };
}
