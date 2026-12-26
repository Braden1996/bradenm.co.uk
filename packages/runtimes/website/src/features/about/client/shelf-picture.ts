/** A book as it lies on the shelf: where its middle is in the window, how it is turned, and how big it is before that. */
interface ShelvedBook {
  readonly image: CanvasImageSource;
  /** The part of the image that shows it: left, top, width and height. */
  readonly part: readonly [number, number, number, number];
  readonly middle: readonly [x: number, y: number];
  readonly turn: DOMMatrix;
  readonly size: readonly [width: number, height: number];
}

export interface ShelfPicture {
  readonly canvas: HTMLCanvasElement;
  /** The same, small: how solid it is at each place, from 0 to 255. */
  readonly coverage: { readonly solid: Uint8Array; readonly width: number; readonly height: number };
}

const COVERAGE_WIDTH = 480;
const sheets = new Map<string, HTMLImageElement>();

/** The one image that every book on a wide shelf is cut from. The shelf has shown it, so it comes from the cache. */
async function readSheet(shelf: HTMLElement) {
  const source = shelf.querySelector<HTMLElement>("[data-atlas-preview-sheet]")?.dataset["atlasPreviewSheet"];
  if (!source) return undefined;
  const known = sheets.get(source);
  const image = known ?? new Image();
  if (!known) image.src = source;
  await image.decode();
  sheets.set(source, image);
  return image;
}

function windowed({ bottom, height, left, right, top, width }: DOMRect) {
  return width > 0 && height > 0 && right > 0 && left < innerWidth && bottom > 0 && top < innerHeight;
}

/** Notes where every book in the window is. A room on its way in is measured where it will come to rest. */
export async function findBooks(shelf: HTMLElement): Promise<ShelvedBook[]> {
  const shift = new DOMMatrix(getComputedStyle(shelf).transform);
  const cards = Array.from(shelf.querySelectorAll<HTMLElement>("[data-book-card]:not([hidden])"));
  const wide = matchMedia("(min-width: 761px)").matches;
  const seen = cards.flatMap((card) => {
    const element = card.querySelector<HTMLElement>(wide ? ".atlas-book__preview" : ".atlas-book__mobile img");
    if (!element) return [];
    const box = element.getBoundingClientRect();
    const rect = new DOMRect(box.x - shift.e, box.y - shift.f, box.width, box.height);
    if (!windowed(rect)) return [];
    const { transform } = getComputedStyle(element);
    return {
      card,
      element,
      middle: [rect.x + rect.width / 2, rect.y + rect.height / 2],
      size: [element.offsetWidth, element.offsetHeight],
      turn: new DOMMatrix(transform),
    } as const;
  });
  if (!wide) {
    return seen.flatMap(({ element, middle, size, turn }) =>
      element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0
        ? { image: element, part: [0, 0, element.naturalWidth, element.naturalHeight], middle, size, turn }
        : [],
    );
  }
  const atlas = shelf.querySelector<HTMLElement>("[data-atlas-preview-sheet]");
  const columns = Number(atlas?.style.getPropertyValue("--atlas-sheet-columns"));
  const rows = Number(atlas?.style.getPropertyValue("--atlas-sheet-rows"));
  const sheet = await readSheet(shelf);
  if (!sheet || !columns || !rows) return [];
  const width = sheet.naturalWidth / columns;
  const height = sheet.naturalHeight / rows;
  return seen.map(({ card, middle, size, turn }) => {
    const column = Math.round((Number.parseFloat(card.style.getPropertyValue("--sprite-x")) / 100) * (columns - 1));
    const row = Math.round((Number.parseFloat(card.style.getPropertyValue("--sprite-y")) / 100) * (rows - 1));
    return { image: sheet, part: [column * width, row * height, width, height], middle, size, turn };
  });
}

/** Draws the books in the window as they lie there, for the dots to take their places and colours from. */
export function drawShelf(books: readonly ShelvedBook[]): ShelfPicture | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const small = document.createElement("canvas");
  small.width = Math.min(COVERAGE_WIDTH, innerWidth);
  small.height = Math.max(1, Math.round((innerHeight * small.width) / innerWidth));
  const context = canvas.getContext("2d");
  const smallContext = small.getContext("2d", { willReadFrequently: true });
  if (!context || !smallContext || books.length === 0) return undefined;
  for (const { image, middle, part, size, turn } of books) {
    context.setTransform(turn.a, turn.b, turn.c, turn.d, ...middle);
    context.drawImage(image, ...part, -size[0] / 2, -size[1] / 2, ...size);
  }
  smallContext.drawImage(canvas, 0, 0, small.width, small.height);
  const { data } = smallContext.getImageData(0, 0, small.width, small.height);
  const solid = Uint8Array.from({ length: small.width * small.height }, (_, pixel) => data[pixel * 4 + 3] ?? 0);
  return { canvas, coverage: { solid, width: small.width, height: small.height } };
}
