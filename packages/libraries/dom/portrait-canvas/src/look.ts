/** How the dots are inked. One look for every picture. */
export const LOOK = {
  /** Size of a dot, before its tone changes it. */
  scale: 0.73,
  /** Ink where it is thinnest and where it is thickest, as RGB. */
  light: [186, 152, 124],
  dark: [42, 29, 22],
  /** How big the lightest and darkest dots are, how sharply that rises with tone, and how opaque they are. */
  sizes: [0.1, 0.95],
  rise: 0.92,
  opacity: 0.92,
} as const;

/** The whole drawing, paint and all. The photo sits in the middle of it. */
export const STAGE_WIDTH = 1440;
export const STAGE_HEIGHT = 800;

/** The photo is drawn a little larger than its frame and a little to the left. */
export const PHOTO_ZOOM = 1.03;
export const PHOTO_SHIFT = 0.008;
