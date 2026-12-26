/** An uncompressed picture with four channels a pixel. */
interface Artwork {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** The pixels beside this one, without wrapping round an edge. */
function neighboursOf(pixel: number, { width, height }: Artwork) {
  const x = pixel % width;
  return [
    ...(x > 0 ? [pixel - 1] : []),
    ...(x < width - 1 ? [pixel + 1] : []),
    ...(pixel >= width ? [pixel - width] : []),
    ...(pixel < width * (height - 1) ? [pixel + width] : []),
  ];
}

/** Every pixel that can be reached from these through pixels like them, in the order it is found. */
function flood(artwork: Artwork, seeds: number[], visited: Uint8Array, included: (pixel: number) => boolean) {
  const found: number[] = [];
  const visit = (pixel: number) => {
    if (visited[pixel] || !included(pixel)) return;
    visited[pixel] = 1;
    found.push(pixel);
  };
  seeds.forEach(visit);
  // The list grows as it is read.
  for (const pixel of found) neighboursOf(pixel, artwork).forEach(visit);
  return found;
}

/** Clears the paper round a drawing, but not paper that the drawing encloses. */
export function clearPaper(artwork: Artwork, isPaper: (red: number, green: number, blue: number) => boolean): void {
  const { data, width, height } = artwork;
  const edges = Array.from({ length: width }, (_, x) => [x, x + width * (height - 1)]);
  for (let y = 0; y < height; y += 1) edges.push([y * width, y * width + width - 1]);
  const paper = flood(artwork, edges.flat(), new Uint8Array(width * height), (pixel) =>
    isPaper(data[pixel * 4] ?? 0, data[pixel * 4 + 1] ?? 0, data[pixel * 4 + 2] ?? 0),
  );
  for (const pixel of paper) data[pixel * 4 + 3] = 0;
}

/** Clears everything but the largest connected drawing. */
export function keepLargest(artwork: Artwork): void {
  const { data, width, height } = artwork;
  const visited = new Uint8Array(width * height);
  const visible = (pixel: number) => Boolean(data[pixel * 4 + 3]);
  let largest: number[] = [];
  for (let pixel = 0; pixel < visited.length; pixel += 1) {
    if (visited[pixel] || !visible(pixel)) continue;
    const drawing = flood(artwork, [pixel], visited, visible);
    if (drawing.length > largest.length) largest = drawing;
  }
  const kept = new Set(largest);
  for (let pixel = 0; pixel < visited.length; pixel += 1) if (!kept.has(pixel)) data[pixel * 4 + 3] = 0;
}
