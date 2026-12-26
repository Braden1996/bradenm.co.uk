import type { Rect } from "@bradenm/portrait-dots/frame";

import type { FigureFiles } from "../src/read-figure";

export interface PosterRequest {
  readonly files: FigureFiles;
  readonly green: { readonly url: string; readonly rect: Rect };
  readonly blue: { readonly url: string; readonly rect: Rect };
  /** Canvas pixels to one of the stage's. */
  readonly scale: number;
}

declare global {
  interface Window {
    /** Set by `poster.effect.ts`. Returns a PNG of the whole stage as a data URL. */
    drawPortraitPoster: (request: PosterRequest) => Promise<string>;
  }
}
