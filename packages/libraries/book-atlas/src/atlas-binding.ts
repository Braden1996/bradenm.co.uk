import { BufferAttribute, BufferGeometry, Color } from "three";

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

const WHITE = new Color(1, 1, 1);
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
  tint: Color = WHITE,
) {
  target.position.push(...at);
  target.normal.push(...facing);
  target.uv.push(...uv);
  target.color.push(tint.r * shade, tint.g * shade, tint.b * shade);
}

/** One ring of an extrusion. `sink` draws the path in towards the solid, `lean` turns its normal to the end. */
interface Station {
  along: number;
  sink: number;
  lean: number;
}

/** Stations from one end of a book to the other, with the last of each end rolled over by `radius`. */
function stations(end: number, radius: number, steps: number): Station[] {
  if (radius === 0 || steps === 0)
    return [
      { along: -end, sink: 0, lean: 0 },
      { along: end, sink: 0, lean: 0 },
    ];
  const near = Array.from({ length: steps + 1 }, (_, index): Station => {
    const angle = (Math.PI / 2) * (index / steps);
    return {
      along: -end + radius * (1 - Math.cos(angle)),
      sink: radius * (1 - Math.sin(angle)),
      lean: angle - Math.PI / 2,
    };
  });
  return [...near, ...near.toReversed().map(({ along, sink, lean }) => ({ along: -along, sink, lean: -lean }))];
}

/** Draw a path of corners out along the spine, through every station in turn. */
function extrude(
  target: Surface,
  path: Corner[],
  rings: Station[],
  uv: (at: Corner, along: number) => [number, number],
  tint: Color = WHITE,
) {
  const facing = path.slice(1).map((end, index) => {
    const start = path[index] ?? end;
    const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
    // Paths run with the solid on their right-hand side.
    return { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
  });
  const blend = (index: number, own: { x: number; y: number }) => {
    const other = facing[index];
    if (!other || other.x * own.x + other.y * own.y < CREASE) return own;
    const length = Math.hypot(own.x + other.x, own.y + other.y);
    return { x: (own.x + other.x) / length, y: (own.y + other.y) / length };
  };
  const put = (at: Corner, normal: { x: number; y: number }, { along, sink, lean }: Station) => {
    const flat = Math.cos(lean);
    vertex(
      target,
      [at.x - normal.x * sink, at.y - normal.y * sink, along],
      [normal.x * flat, normal.y * flat, Math.sin(lean)],
      uv(at, along),
      at.shade,
      tint,
    );
  };
  for (const [index, own] of facing.entries()) {
    const start = path[index];
    const end = path[index + 1];
    if (!start || !end) continue;
    const before = blend(index - 1, own);
    const after = blend(index + 1, own);
    for (const [ring, far] of rings.slice(1).entries()) {
      const near = rings[ring] ?? far;
      put(start, before, near);
      put(start, before, far);
      put(end, after, far);
      put(start, before, near);
      put(end, after, far);
      put(end, after, near);
    }
  }
}

/** Close the end of a sheet of board: the thin edge between its outer and inner faces. */
function cap(target: Surface, outer: Corner[], inner: Corner[], along: number, facing: 1 | -1, tint: Color) {
  for (let index = 0; index + 1 < outer.length; index++) {
    const a = outer[index];
    const b = outer[index + 1];
    const c = inner[index + 1];
    const d = inner[index];
    if (!a || !b || !c || !d) continue;
    const ring = facing === 1 ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const at of ring) vertex(target, [at.x, at.y, along], [0, 0, facing], [0, 0], 1, tint);
  }
}

/** A quarter turn round `centre`, from one compass angle to the next, ends included. */
function turn(x: number, y: number, radius: number, from: number, to: number, steps: number): Corner[] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = from + (to - from) * (index / steps);
    return corner(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
  });
}

/** Move every corner of a path towards the solid. */
function inwards(path: Corner[], distance: number, shade: (at: Corner) => number): Corner[] {
  return path.map((at, index) => {
    const before = path[index - 1] ?? at;
    const after = path[index + 1] ?? at;
    const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
    return corner(
      at.x + ((after.y - before.y) / length) * distance,
      at.y - ((after.x - before.x) / length) * distance,
      shade(at),
    );
  });
}

/** The striped silk sewn over each end of a hardback's spine. */
function headband(target: Surface, x: number, low: number, high: number, tail: number, silk: Color) {
  const stripes = Math.max(5, Math.round((high - low) / 0.016));
  const reach = 0.034;
  const rise = 0.02;
  const steps = 5;
  for (const facing of [1, -1] as const) {
    for (let stripe = 0; stripe < stripes; stripe++) {
      const from = low + ((high - low) * stripe) / stripes;
      const to = low + ((high - low) * (stripe + 1)) / stripes;
      const tint = stripe % 2 ? SILK : silk;
      const at = (step: number) => {
        const angle = Math.PI * (step / steps);
        const normal: [number, number, number] = [-Math.cos(angle), 0, facing * Math.sin(angle)];
        return { x: x + reach * (0.5 - 0.5 * Math.cos(angle)), z: facing * (tail + rise * Math.sin(angle)), normal };
      };
      for (let step = 0; step < steps; step++) {
        const a = at(step);
        const b = at(step + 1);
        const corners = [
          { ...a, y: from },
          { ...b, y: from },
          { ...b, y: to },
          { ...a, y: to },
        ];
        for (const index of facing === 1 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
          const point = corners[index];
          if (point) vertex(target, [point.x, point.y, point.z], point.normal, [0, 0], 1, tint);
        }
      }
    }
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

const SILK = new Color(0xf1e6cf);
/** Card is only printed on its faces. Cut through, or seen from inside, it is this. */
const CARD = new Color(0xf4eee0);
/** The thickness of paper that one repeat of the page texture covers. */
const LEAF_SPAN = 0.42;
const ENDPAPERS = [0xf2e9d8, 0xe9dcc3, 0xd9cfbd, 0xefe8dc].map((paper) => new Color(paper));

export interface AtlasBinding {
  /** Every board edge and inner face, tinted with its own colour. */
  boards: BufferGeometry;
  /** The curved strip across the spine, addressed 0–1 for its lettering. */
  spine: BufferGeometry;
  /** The front cover, following the hinge, addressed 0–1 across the artwork. */
  face: BufferGeometry;
  /** The back cover, addressed 0–1 as it reads when the book is turned over. */
  back: BufferGeometry;
  pages: BufferGeometry;
}

/**
 * A book as it is bound. Hardbacks have boards that overhang the pages, a rounded
 * spine and a deep French groove; paperbacks are cut flush with a tight square
 * spine, a soft reading crease and a cover that no longer lies quite flat.
 *
 * `fine` rolls the edges over and sews in headbands, for a book held close enough to
 * see them. The shape is otherwise the same as on the table.
 */
export function bindBook(profile: Profile, square: boolean, binding: Color, fine: boolean): AtlasBinding {
  const { width, height, depth, hardback, seed } = profile;
  const left = -width / 2;
  const right = width / 2;
  const end = height / 2;
  const thickness = hardback ? 0.036 : 0.011;
  const bulge = hardback ? Math.min(0.1, depth * 0.3) : Math.min(0.024, depth * 0.2);
  const shoulder = left + bulge;
  const worn = ((seed >>> 5) & 255) / 255;
  const lift = hardback ? 0.004 : 0.012 + worn * 0.042;
  const groove = hardback
    ? { at: shoulder + 0.085, reach: 0.075, deep: 0.026, shade: 0.7 }
    : { at: shoulder + 0.15, reach: 0.035, deep: 0.005 + worn * 0.005, shade: 0.86 };
  // How far the light rolls over an edge: a jacket folded round board, or the cut edge of card.
  const roll = fine ? (hardback ? 0.013 : 0.0035) : 0;
  const rings = stations(end, roll, fine ? 4 : 0);

  // The front cover, from the spine's shoulder to the fore-edge.
  const steps = fine ? 44 : 22;
  const front: Corner[] = [];
  for (let index = 0; index <= steps; index++) {
    // Crowd the corners into the hinge, where all the curvature is.
    const progress = index / steps;
    const x = shoulder + (right - roll - shoulder) * (0.35 * progress + 0.65 * progress ** 3);
    const dip = 1 - smooth(Math.abs(x - groove.at) / groove.reach);
    const open = smooth((x - groove.at) / (right - groove.at)) ** 2;
    front.push(corner(x, depth - groove.deep * dip + lift * open, 1 - (1 - groove.shade) * dip));
  }
  const fore = front.at(-1) ?? corner(right, depth);

  // Round the spine from the back board up to the front one.
  const spinePath: Corner[] = [];
  if (hardback) {
    const round = fine ? 28 : 12;
    for (let index = 0; index <= round; index++) {
      const angle = Math.PI * (index / round);
      spinePath.push(corner(shoulder - bulge * Math.sin(angle), depth * (0.5 - 0.5 * Math.cos(angle))));
    }
  } else {
    const round = fine ? 6 : 3;
    spinePath.push(
      ...turn(shoulder, bulge, bulge, -Math.PI / 2, -Math.PI, round),
      ...turn(shoulder, depth - bulge, bulge, Math.PI, Math.PI / 2, round),
    );
  }
  const under = [corner(right - roll, 0), corner(shoulder, 0)];
  const outer = [corner(right - roll, 0), ...spinePath, ...front.slice(1)];
  const middle = depth / 2;
  const inner = inwards(outer, thickness, (at) => (at.y > middle ? 0.62 : 0.5));

  const boards = surface();
  const spine = surface();
  const face = surface();
  const reverse = surface();
  const plain = (at: Corner, along: number): [number, number] => [at.x, along];
  const reading = (at: Corner, along: number): [number, number] => [
    (right - at.x) / (right - shoulder),
    0.5 - along / height,
  ];
  const lining = hardback ? (ENDPAPERS[(seed >>> 9) % ENDPAPERS.length] ?? CARD) : CARD;
  const edge = hardback ? binding : CARD;
  // A hardback's cover folds over its fore-edge. A paperback's is cut there, and shows its card.
  const over = turn(fore.x, fore.y - roll, roll, Math.PI / 2, 0, 4).slice(1);
  const beneath = turn(right - roll, roll, roll, 0, -Math.PI / 2, 4).slice(0, -1);
  const folded = fine ? [...front, ...over] : front;
  extrude(reverse, fine ? [...beneath, ...under] : under, rings, reading);
  const ends = stations(end - roll * 0.5, 0, 0);
  extrude(boards, [corner(right, fore.y - roll), corner(right, fore.y - thickness)], ends, plain, edge);
  extrude(boards, [corner(right, thickness), corner(right, roll)], ends, plain, edge);
  extrude(boards, inner.toReversed(), ends, plain, lining);
  const rim = inwards(outer, roll, () => 1);
  cap(boards, rim, inner, end, 1, edge);
  cap(boards, rim, inner, -end, -1, edge);
  extrude(spine, spinePath, rings, (at, along) => [at.y / depth, 0.5 - along / height]);

  // A square jacket keeps its proportions and leaves plain board above and below.
  const reach = square ? Math.min(end, (right - shoulder) / 2) : end;
  if (square) extrude(boards, folded, rings, plain, binding);
  const raised = square ? front.map((at) => corner(at.x, at.y + 0.003, at.shade)) : folded;
  extrude(face, raised, square ? stations(reach, 0, 0) : rings, (at, along) => [
    Math.min(1, (at.x - shoulder) / (right - shoulder)),
    0.5 - along / (reach * 2),
  ]);

  // Pages: square to the spine on a paperback, set back under the boards on a hardback.
  const inset = hardback ? 0.05 : 0.006;
  const low = thickness;
  const high = depth - thickness;
  const hollow = hardback ? Math.min(0.045, depth * 0.12) : 0.006;
  const block: Corner[] = [];
  const leaves = fine ? 20 : 10;
  for (let index = 0; index <= leaves; index++) {
    const at = index / leaves;
    const shade = 0.6 + 0.4 * smooth(Math.min(at, 1 - at) * 7);
    block.push(corner(right - inset - hollow * Math.sin(Math.PI * at), high + (low - high) * at, shade));
  }
  const pages = surface();
  const tail = end - inset;
  // Leaves are as thick in a short book as in a long one.
  extrude(pages, block, stations(tail, 0, 0), (at, along) => [along * 0.31, at.y / LEAF_SPAN]);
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
        vertex(
          pages,
          [at.x, at.y, facing * tail],
          [0, 0, facing],
          [at.x * 0.31, at.y / LEAF_SPAN],
          at.x === heart ? at.shade * 0.72 : at.shade,
        );
    }
  }
  if (fine && hardback) headband(pages, heart, low, high, tail, binding);
  return {
    boards: geometry(boards),
    spine: geometry(spine),
    face: geometry(face),
    back: geometry(reverse),
    pages: geometry(pages),
  };
}
