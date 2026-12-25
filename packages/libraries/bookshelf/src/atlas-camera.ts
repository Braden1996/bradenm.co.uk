import { ATLAS, atlasFixed, atlasLayout, type AtlasBook, type AtlasLayout } from "./atlas-layout";

export interface AtlasCamera {
  zoom: number;
  x: number;
  y: number;
}
type ViewPlacement = AtlasLayout["positions"][number] & { rotation?: number; lift?: number; scale?: number };
export interface AtlasView {
  layout: Omit<AtlasLayout, "positions"> & { positions: ViewPlacement[] };
  unit: number;
  width: number;
  height: number;
  camera: AtlasCamera;
}
export const ATLAS_PADDING = 8;
const ATLAS_MAX_ZOOM = 6;

/** Reading order is left to right, then down; search rank determines the book in each slot. */
export function atlasSearchLayout(books: Pick<AtlasBook, "profile">[]): AtlasView["layout"] {
  const cellWidth = Math.max(2.5, ...books.map((book) => book.profile.width)) + 0.7;
  const cellDepth = Math.max(3.8, ...books.map((book) => book.profile.height)) + 0.65;
  const columns = Math.max(
    1,
    Math.min(books.length, Math.ceil(Math.sqrt((books.length * 1.65 * cellDepth * Math.sin(ATLAS.pitch)) / cellWidth))),
  );
  const rows = Math.max(1, Math.ceil(books.length / columns));
  return {
    width: ATLAS.insetX * 2 + columns * cellWidth,
    height: ATLAS.insetY * 2 + rows * cellDepth * Math.sin(ATLAS.pitch),
    positions: books.map((book, index) => ({
      x: ATLAS.insetX + ((index % columns) + 0.5) * cellWidth,
      z: (Math.floor(index / columns) + 0.5) * cellDepth,
      width: book.profile.width,
      length: book.profile.height + book.profile.depth * 0.5,
      rotation: 0,
    })),
  };
}

/** Room under each found book for its title and author, in pixels, and the least size worth captioning. */
const CAPTION = { height: 88, unit: 40, books: 40, margin: 16 };

export interface AtlasResults {
  layout: AtlasView["layout"];
  columns: number;
  /** How wide a caption may run under each book, in pixels; zero when they would be too small to read. */
  captionWidth: number;
}

/**
 * Lay search results out for the table they are on: as large as the space allows, gathered
 * in the middle rather than flung to its edges, and standing on a common line over their captions.
 */
export function atlasResultsLayout(books: Pick<AtlasBook, "profile">[], width: number, height: number): AtlasResults {
  const projection = Math.sin(ATLAS.pitch);
  const lengths = books.map(({ profile }) => profile.height + profile.depth * 0.5);
  const bookWidth = Math.max(2.5, ...books.map(({ profile }) => profile.width));
  const bookHeight = Math.max(3.4, ...lengths) * projection;
  const across = Math.max(1, width - ATLAS_PADDING * 2);
  const down = Math.max(1, height - ATLAS_PADDING * 2);
  const arrange = (caption: number) => {
    let best = { unit: 0, columns: 1, rows: 1 };
    let bestScore = 0;
    for (let columns = Math.max(1, books.length); columns > 0; columns--) {
      const rows = Math.max(1, Math.ceil(books.length / columns));
      const unit = Math.min(
        (across - ATLAS.insetX * 2 - (caption ? CAPTION.margin * 2 : 0)) / (columns * (bookWidth + 0.7)),
        (down - ATLAS.insetY * 2 - (caption ? CAPTION.margin : 0) - rows * caption) / (rows * (bookHeight + 0.5)),
        92,
      );
      // One book alone on a last row looks left behind, so slightly smaller books in full rows win.
      const score = unit * (0.75 + (0.25 * books.length) / (columns * rows));
      if (score > bestScore) {
        best = { unit, columns, rows };
        bestScore = score;
      }
    }
    return best;
  };
  let caption = books.length <= CAPTION.books ? CAPTION.height : 0;
  let { unit, columns, rows } = arrange(caption);
  if (caption && unit < CAPTION.unit) {
    caption = 0;
    ({ unit, columns, rows } = arrange(caption));
  }
  if (unit <= 0) return { layout: atlasSearchLayout(books), columns: 1, captionWidth: 0 };
  const cell = { x: (bookWidth + 0.7) * unit, y: (bookHeight + 0.5) * unit + caption };
  const spare = {
    x: across - (caption ? CAPTION.margin * 2 : 0) - columns * cell.x,
    y: down - (caption ? CAPTION.margin : 0) - rows * cell.y,
  };
  // A few books keep company; many spread out to fill the table.
  const few = books.length <= CAPTION.books;
  const gap = {
    x: Math.min(spare.x / columns, few ? cell.x * 0.3 : Infinity),
    y: Math.min(spare.y / rows, few ? cell.y * 0.16 : Infinity),
  };
  const left = (across - columns * (cell.x + gap.x)) / 2;
  // The middle of a table looks a little above its true centre.
  const head = caption ? CAPTION.margin : 0;
  const top = head + (down - head - rows * (cell.y + gap.y)) * 0.46;
  return {
    columns,
    captionWidth: caption ? Math.floor(cell.x + gap.x - 18) : 0,
    layout: {
      width: across / unit,
      height: down / unit,
      positions: books.map(({ profile }, index) => {
        const length = lengths[index] ?? 0;
        const x = left + ((index % columns) + 0.5) * (cell.x + gap.x);
        const foot = top + Math.floor(index / columns) * (cell.y + gap.y) + gap.y / 2 + (bookHeight + 0.25) * unit;
        const y = caption ? foot - (length * projection * unit) / 2 : foot - (bookHeight * unit) / 2;
        return { x: x / unit, z: (y / unit - ATLAS.insetY) / projection, width: profile.width, length, rotation: 0 };
      }),
    },
  };
}

/** The same spread is printed by Astro and fitted by the browser; resizing never reorders it. */
export function atlasTableLayout(books: Pick<AtlasBook, "profile">[]): AtlasLayout {
  const estimate = Math.max(1, Math.round(Math.sqrt(books.length / 1.7)));
  let best = atlasLayout(books, estimate);
  for (let rows = Math.max(1, estimate - 2); rows <= estimate + 3; rows++) {
    const candidate = atlasLayout(books, rows);
    if (
      Math.abs(Math.log(candidate.width / candidate.height / 1.65)) <
      Math.abs(Math.log(best.width / best.height / 1.65))
    )
      best = candidate;
  }
  return best;
}

export function atlasFittedView(layout: AtlasLayout, width: number, height: number, camera: AtlasCamera): AtlasView {
  const innerWidth = Math.max(1, width - ATLAS_PADDING * 2);
  const innerHeight = Math.max(1, height - ATLAS_PADDING * 2);
  const unit = Math.min(innerWidth / layout.width, innerHeight / layout.height, 92);
  // Expand the gaps along the spare axis, keeping covers proportional and footprints apart.
  const positions = layout.positions.map((position) => ({
    ...position,
    x: (ATLAS_PADDING + (position.x / layout.width) * innerWidth) / unit,
    z:
      ((ATLAS_PADDING + ((ATLAS.insetY + position.z * Math.sin(ATLAS.pitch)) / layout.height) * innerHeight) / unit -
        ATLAS.insetY) /
      Math.sin(ATLAS.pitch),
  }));
  return { layout: { ...layout, positions }, unit, width, height, camera };
}

export function atlasClampCamera(camera: AtlasCamera, width: number, height: number): AtlasCamera {
  const zoom = Math.max(1, Math.min(ATLAS_MAX_ZOOM, camera.zoom));
  return {
    zoom,
    x: Math.max(width * (1 - zoom), Math.min(0, camera.x)),
    y: Math.max(height * (1 - zoom), Math.min(0, camera.y)),
  };
}

export function atlasZoomAt(
  camera: AtlasCamera,
  zoom: number,
  x: number,
  y: number,
  width: number,
  height: number,
): AtlasCamera {
  const target = Math.max(1, Math.min(ATLAS_MAX_ZOOM, zoom));
  const ratio = target / camera.zoom;
  return atlasClampCamera(
    { zoom: target, x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio },
    width,
    height,
  );
}

export function atlasTableStyle(layout: AtlasLayout) {
  return `--atlas-padding:${ATLAS_PADDING}px;--atlas-world-width:${layout.width};--atlas-world-height:${layout.height}`;
}
export function atlasBookStyle(layout: AtlasLayout, index: number): string {
  const position = layout.positions[index];
  if (!position) return "";
  const projection = Math.sin(ATLAS.pitch);
  return `--book-x:${atlasFixed(position.x / layout.width)};--book-y:${atlasFixed((ATLAS.insetY + position.z * projection) / layout.height)};--book-footprint-width:${atlasFixed(position.width)};--book-footprint-height:${atlasFixed(position.length * projection)}`;
}
