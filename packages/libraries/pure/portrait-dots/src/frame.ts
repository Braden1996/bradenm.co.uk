/** Every picture, shape and dot is measured in this frame, in photo pixels. */
export const WIDTH = 1200;
export const HEIGHT = 800;
export const PIXELS: number = WIDTH * HEIGHT;

/** Shapes are kept at half size, which is as sharp as an outline made of dots can show. */
export const HALF_WIDTH: number = WIDTH / 2;
export const HALF_HEIGHT: number = HEIGHT / 2;
export const HALF_PIXELS: number = HALF_WIDTH * HALF_HEIGHT;

/** A dot's place is kept in quarters of a pixel, so that two bytes hold it. */
export const PLACE_STEPS = 4;

/** Left, top, width and height. */
export type Rect = readonly [left: number, top: number, width: number, height: number];
export type Point = readonly [x: number, y: number];
