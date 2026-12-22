import type { AtlasView } from "./atlas-camera";
import { ATLAS, type AtlasBook } from "./atlas-layout";

/** How far into the move the last book waits before it sets off. */
const STAGGER = 0.3;
/** A hand's movement: away gently, most of the way at once, and set down without a bounce. */
const ease = (progress: number) => 1 - (1 - progress) ** 3 * (1 + 2 * progress);

/**
 * Capture screen positions so a new query can redirect an unfinished move without a jump.
 * Books are lifted and set down one after another across the table, the far ones higher.
 */
export function atlasTransition(from: AtlasView, before: AtlasBook[], to: AtlasView, after: AtlasBook[]) {
  const projection = Math.sin(ATLAS.pitch);
  const fromUnit = from.unit * from.camera.zoom;
  const origins = new Map(
    before.map((book, index) => {
      const position = from.layout.positions[index];
      return [
        book.id,
        position
          ? {
              ...position,
              x: position.x * fromUnit + from.camera.x,
              y: (ATLAS.insetY + position.z * projection) * fromUnit + from.camera.y,
              rotation: position.rotation ?? book.profile.rotation,
              scale: position.scale ?? 1,
            }
          : null,
      ];
    }),
  );
  return (progress: number): AtlasView => {
    if (progress >= 1) return to;
    const unit = fromUnit + (to.unit - fromUnit) * ease(progress);
    const width = Math.max(1, to.width);
    return {
      ...to,
      camera: { zoom: 1, x: 0, y: 0 },
      unit,
      layout: {
        ...to.layout,
        positions: to.layout.positions.map((position, index) => {
          const book = after[index];
          const origin = book ? origins.get(book.id) : null;
          const x = position.x * to.unit;
          const wait = STAGGER * Math.min(1, Math.max(0, x / width));
          const local = Math.min(1, Math.max(0, (progress - wait) / (1 - STAGGER)));
          const t = ease(local);
          const mix = (a: number, b: number) => a + (b - a) * t;
          const y = (ATLAS.insetY + position.z * projection) * to.unit;
          const rotation = position.rotation ?? book?.profile.rotation ?? 0;
          const reach = origin ? Math.hypot(x - origin.x, y - origin.y) / to.unit : 0;
          return {
            ...position,
            lift: mix(origin?.lift ?? 0, 0) + Math.min(0.7, reach * 0.09) * Math.sin(Math.PI * t),
            x: mix(origin?.x ?? x, x) / unit,
            z: (mix(origin?.y ?? y, y) / unit - ATLAS.insetY) / projection,
            width: mix(origin?.width ?? position.width, position.width),
            length: mix(origin?.length ?? position.length, position.length),
            rotation: mix(origin?.rotation ?? rotation, rotation),
            scale: mix(origin?.scale ?? 0, 1),
          };
        }),
      },
    };
  };
}
