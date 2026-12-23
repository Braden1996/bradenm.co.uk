/*
 * The sheet of painted dabs that joins a name to its note: one row of equal
 * cells per name. The trail cells cross from the note stroke's last pigment to
 * its first, left to right, which is the order a trail meets them on the page:
 * a note to the left ends on its underline's tail, one to the right on its
 * head. The arrowhead's two touches follow, once in each of those colours.
 */
export const DAB_CELL_WIDTH = 20;
export const DAB_CELL_HEIGHT = 9;
export const TRAIL_CELLS = 12;
export const ARROW_CELLS = { left: TRAIL_CELLS, right: TRAIL_CELLS + 2 } as const;
/** Length of an arrowhead touch in its cell, so its wet end can sit on the tip. */
export const ARROW_DAB_LENGTH = 10;
