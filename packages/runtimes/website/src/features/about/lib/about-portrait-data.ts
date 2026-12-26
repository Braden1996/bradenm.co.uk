export interface AboutPortraitAssets {
  /** Responsive static poster candidates, shared with the first-paint preload. */
  posterSrcSet: string;
  posterAvifSrcSet: string;
  /** Foreground paint candidates. */
  footSrcSet: string;
  footSizes: string;
  paint: { green: string; blue: string; foot: string };
  posterSizes: string;
}
