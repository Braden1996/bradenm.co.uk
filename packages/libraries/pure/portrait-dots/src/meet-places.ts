const RANKS = 1024;
/** How much of a dot's rank is chance, so that the crowd streams across loosely instead of in columns. */
const LOOSE = 0.4;

/** The indices of `count` things from left to right, roughly. */
function leftToRight(count: number, share: (index: number) => number, random: () => number) {
  const rankOf = new Uint16Array(count);
  const starts = new Uint32Array(RANKS + 1);
  for (let index = 0; index < count; index += 1) {
    const rank = Math.floor((share(index) * (1 - LOOSE) + random() * LOOSE) * (RANKS - 1));
    rankOf[index] = rank;
    starts[rank + 1] = (starts[rank + 1] ?? 0) + 1;
  }
  for (let rank = 1; rank <= RANKS; rank += 1) starts[rank] = (starts[rank] ?? 0) + (starts[rank - 1] ?? 0);
  const order = new Uint32Array(count);
  for (let index = 0; index < count; index += 1) {
    const rank = rankOf[index] ?? 0;
    const at = starts[rank] ?? 0;
    order[at] = index;
    starts[rank] = at + 1;
  }
  return order;
}

/**
 * Gives every dot somewhere to land: places on the left to dots on the left. `coverage` is how solid each cell of
 * a small picture is, and only solid cells are landed on. Returns x and y for each dot, from 0 to 65535 across
 * the picture, and the share of the picture that is solid.
 */
export function meetPlaces(
  dotShare: (dot: number) => number,
  dots: number,
  coverage: { readonly solid: Uint8Array; readonly width: number; readonly height: number },
  random: () => number = Math.random,
): { places: Uint16Array<ArrayBuffer>; solidShare: number } {
  const { solid, width, height } = coverage;
  const cells: number[] = [];
  for (let cell = 0; cell < solid.length; cell += 1) if ((solid[cell] ?? 0) > 150) cells.push(cell);
  const places = new Uint16Array(dots * 2);
  const solidShare = cells.length / solid.length;
  if (cells.length === 0) return { places, solidShare };

  const cellOf = (spot: number) => cells[Math.floor(((spot + 0.5) * cells.length) / dots)] ?? 0;
  const fromDots = leftToRight(dots, dotShare, random);
  const toSpots = leftToRight(dots, (spot) => (cellOf(spot) % width) / width, random);
  for (let index = 0; index < dots; index += 1) {
    const dot = fromDots[index] ?? 0;
    const cell = cellOf(toSpots[index] ?? 0);
    places[dot * 2] = (((cell % width) + random()) / width) * 65_535;
    places[dot * 2 + 1] = ((Math.floor(cell / width) + random()) / height) * 65_535;
  }
  return { places, solidShare };
}
