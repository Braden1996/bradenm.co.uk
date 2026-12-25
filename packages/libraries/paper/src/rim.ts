/** A rounded rectangle, in CSS pixels. */
interface RoundedBox {
  height: number;
  radius: number;
  width: number;
}

interface RimPoint {
  /** How far inside the edge, in CSS pixels; negative outside. */
  depth: number;
  /** Where along the edge, from 0 to 1, clockwise from the start of the top edge. */
  along: number;
  /** The way the edge faces. */
  normalX: number;
  normalY: number;
}

export function rimPerimeter({ width, height, radius }: RoundedBox): number {
  return 2 * (width - 2 * radius) + 2 * (height - 2 * radius) + 2 * Math.PI * radius;
}

/** Measure a point against a rounded rectangle, walking its edge clockwise from the top-left corner's end. */
export function rimPoint(x: number, y: number, shape: RoundedBox): RimPoint {
  const { width, height, radius } = shape;
  const flatX = width - 2 * radius;
  const flatY = height - 2 * radius;
  const quarter = (Math.PI / 2) * radius;
  const perimeter = rimPerimeter(shape);
  const cornerX = Math.min(width - radius, Math.max(radius, x));
  const cornerY = Math.min(height - radius, Math.max(radius, y));
  const outX = x - cornerX;
  const outY = y - cornerY;

  if (outX === 0 || outY === 0) {
    // Beside a straight run, or in the flat middle, where the nearest edge wins.
    const top = y;
    const bottom = height - y;
    const left = x;
    const right = width - x;
    const nearest = Math.min(top, bottom, left, right);

    if (nearest === top && outX === 0) {
      return { along: (x - radius) / perimeter, depth: top, normalX: 0, normalY: -1 };
    }
    if (nearest === right) {
      return { along: (flatX + quarter + y - radius) / perimeter, depth: right, normalX: 1, normalY: 0 };
    }
    if (nearest === bottom) {
      return {
        along: (flatX + flatY + 2 * quarter + width - radius - x) / perimeter,
        depth: bottom,
        normalX: 0,
        normalY: 1,
      };
    }
    return {
      along: (2 * flatX + flatY + 3 * quarter + height - radius - y) / perimeter,
      depth: left,
      normalX: -1,
      normalY: 0,
    };
  }

  const distance = Math.hypot(outX, outY);
  const angle = Math.atan2(outY, outX);
  const corner =
    outX > 0
      ? outY < 0
        ? flatX + (angle + Math.PI / 2) * radius
        : flatX + quarter + flatY + angle * radius
      : outY > 0
        ? 2 * flatX + flatY + 2 * quarter + (angle - Math.PI / 2) * radius
        : 2 * flatX + 2 * flatY + 3 * quarter + (angle + Math.PI) * radius;

  return { along: corner / perimeter, depth: radius - distance, normalX: outX / distance, normalY: outY / distance };
}
