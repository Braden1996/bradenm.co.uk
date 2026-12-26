import type { Point, Rect } from "./frame";

/** Seconds: starts, is fully there, starts to go, and is gone. */
export type Span = readonly [starts: number, full: number, ends: number, gone: number];

/**
 * What one picture may do besides stand there: an arm that carries a spoon between a cup and a mouth. Leave it
 * out and the dots still live, part for the pointer and fly to the shelf. Times are in seconds, places in photo
 * pixels and angles in radians.
 */
export interface Story {
  /** One trip from the cup to the mouth and back, and the moment in it that the still picture shows. */
  readonly length: number;
  readonly start: number;
  /** Trips until the cup is empty. */
  readonly servings: number;
  readonly arm: {
    /** Where the pictures of the arm lie, and when each of its eight poses is the right one. */
    readonly rect: Rect;
    readonly poses: readonly [number, number, number, number, number, number, number, number];
    /** The line it bends along: from the elbow, which way, and how far along each of its four joints is. */
    readonly elbow: Point;
    readonly along: Point;
    readonly joints: readonly [number, number, number, number];
  };
  readonly spoon: {
    readonly grip: Point;
    readonly bowl: Point;
    /** Where the scoop was drawn, before it is set in the bowl. */
    readonly scoopAt: Point;
    /** How far it sits back in the hand from where the motion has it, and which way. */
    readonly slide: { readonly distance: number; readonly angle: number };
    /** How much further down it reaches for the last of the cup, and when it leaves and comes back. */
    readonly deeper: { readonly move: Point; readonly turn: number; readonly out: Point; readonly back: Point };
    readonly loaded: Span;
  };
  /** The nod towards the spoon. */
  readonly head: {
    readonly centre: Point;
    readonly size: Point;
    readonly pivot: Point;
    readonly move: readonly [x: number, y: number, turn: number];
    readonly times: Span;
  };
  readonly mouth: { readonly rect: Rect; readonly times: Span };
  readonly cup: {
    readonly rect: Rect;
    /** The rim's near half, as an ellipse. Whatever is below it is inside the cup and hidden. */
    readonly wall: { readonly centre: Point; readonly along: Point; readonly size: Point };
    /** Something that stands in the cup only until it is empty. */
    readonly lastStage: readonly Point[];
  };
  readonly ending: { readonly rect: Rect };
}
