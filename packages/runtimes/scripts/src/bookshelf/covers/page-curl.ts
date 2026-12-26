/** An uncompressed picture, its channels side by side. */
export interface RawImage {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly channels: number;
}

/*
 * Google's `edge=curl` thumbnails carry a drawn page-curl in the bottom-right
 * corner: a white lobe of turned-up page with a grey shadow along its upper-
 * left edge. Measured by diffing a thumbnail against its curl-free twin, the
 * lobe is about 0.23w tall and bulges to 0.20w wide a little above the foot.
 * `curlExtent(v)` is that outline, with a pixel or two to spare: for a row v
 * (in widths) above the bottom edge, how far in from the right edge (also in
 * widths) the curl reaches. Zero above the lobe.
 */
const curlProfile: readonly (readonly [number, number])[] = [
  [0, 0.145],
  [0.03, 0.175],
  [0.07, 0.185],
  [0.1, 0.19],
  [0.115, 0.16],
  [0.13, 0.12],
  [0.145, 0.09],
  [0.16, 0.07],
  [0.19, 0.05],
  [0.21, 0.035],
  [0.235, 0.02],
  [0.26, 0],
];

function curlExtent(v: number) {
  const next = curlProfile.findIndex(([row]) => v <= row);
  const [from, to] = [curlProfile[Math.max(0, next - 1)], curlProfile[next]];
  if (!from || !to) return 0;
  return from === to ? to[1] : from[1] + ((v - from[0]) / (to[0] - from[0])) * (to[1] - from[1]);
}

function buildCurlMask(width: number, height: number) {
  const mask = new Uint8Array(width * height);
  const rows = Math.min(height, Math.ceil(width * (curlProfile.at(-1)?.[0] ?? 0)));

  for (let y = height - rows; y < height; y += 1) {
    const extent = Math.ceil(width * curlExtent((height - 1 - y) / width));
    mask.fill(1, y * width + Math.max(0, width - extent), (y + 1) * width);
  }

  return mask;
}

/*
 * Not every thumbnail the API hands out with `edge=curl` in its URL actually
 * has one drawn — publisher-supplied images come back as they are. So look
 * before painting. The drawn curl is the same picture every time, scaled with
 * the thumbnail: on each row up from the bottom edge there is a run of near-
 * white paper in from the right edge, 0.118w long at the foot and shrinking by
 * 0.62px a row until it is gone at about 0.18w up, with a step down into grey
 * shadow right after it. Measured on the shipped 96px assets the runs are
 * 11, 10, 9, 9, 8, 8, 7, 7, 6, 5, 5, 4, 3, 3, 2, 2, 1. So test each row for
 * paper where the ramp says paper and a step right after it: a white cover
 * has the paper but no step (unless the curl is drawn on it, when the step is
 * its only trace); text in a white corner steps, but not along that ramp row
 * after row; a dark or coloured cover has no paper at all.
 */
export function hasPageCurl({ data, width, height, channels }: RawImage): boolean {
  if (width < 24 || height < Math.round(width * 0.26)) return false;

  const sample = (x: number, y: number) => {
    const offset = (y * width + Math.max(0, x)) * channels;
    return ((data[offset] ?? 0) * 299 + (data[offset + 1] ?? 0) * 587 + (data[offset + 2] ?? 0) * 114) / 1000;
  };
  let checked = 0;
  let matched = 0;

  for (let row = 1; row <= Math.round(width * 0.18); row += 1) {
    const run = Math.round(width * 0.1177 - 0.62 * row);
    if (run < 1) break;

    const y = height - 1 - row;
    let paper = 0;
    // The paper zone: everything the ramp says is turned page on this row.
    for (let x = width - run; x < width; x += 1) paper += sample(x, y);
    const mean = paper / run;
    checked += 1;
    if (mean < 212) continue;

    // And the shadow zone right after it: a step down within four pixels.
    const shadow = [1, 2, 3, 4].map((step) => width - run - step).filter((x) => x >= 0);
    if (shadow.some((x) => sample(x, y) <= Math.min(214, mean - 26))) matched += 1;
  }

  return checked > 0 && matched / checked >= 0.75;
}

/*
 * Paint the curl out by diffusion: every masked pixel settles to the average
 * of its neighbours, with the cover's own pixels around the lobe held fixed, so
 * flat fields stay flat, gradients carry on, and anything crossing the edge
 * softens into the corner instead of being dragged across it in streaks.
 */
export function paintOutPageCurl({ data, width, height, channels }: RawImage): Uint8Array {
  const mask = buildCurlMask(width, height);
  const painted = Uint8Array.from(data);
  // Each hidden pixel with the neighbours it has inside the picture.
  const targets = Array.from(mask).flatMap((hidden, index) => {
    if (!hidden) return [];
    const x = index % width;
    const neighbours = [
      x > 0 ? index - 1 : -1,
      x < width - 1 ? index + 1 : -1,
      index - width,
      index + width < mask.length ? index + width : -1,
    ];
    return { index, neighbours: neighbours.filter((neighbour) => neighbour >= 0) };
  });
  const seeds = targets.flatMap(({ neighbours }) => neighbours.filter((neighbour) => !mask[neighbour]));

  for (let channel = 0; channel < channels; channel += 1) {
    const values = Float32Array.from({ length: mask.length }, (_, index) => data[index * channels + channel] ?? 0);
    const valueAt = (index: number) => values[index] ?? 0;
    const average = (indices: number[]) => indices.reduce((sum, index) => sum + valueAt(index), 0) / indices.length;
    const seed = seeds.length > 0 ? average(seeds) : 255;
    for (const { index } of targets) values[index] = seed;
    for (let round = 0; round < 400; round += 1) {
      const next = targets.map(({ neighbours }) => average(neighbours));
      for (const [at, { index }] of targets.entries()) values[index] = next[at] ?? 0;
    }
    for (const { index } of targets) {
      painted[index * channels + channel] = Math.round(Math.min(255, Math.max(0, valueAt(index))));
    }
  }

  return painted;
}
