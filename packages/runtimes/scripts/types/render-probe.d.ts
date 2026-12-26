import type { RenderMeasurement } from "../src/measure/render-probe";

declare global {
  interface Window {
    /** Put in a page by the script that measures it. */
    readRenderMeasurement: () => RenderMeasurement;
  }

  /** Chromium's layout shift entry, which TypeScript's own types leave out. */
  class LayoutShift extends PerformanceEntry {
    readonly value: number;
    readonly hadRecentInput: boolean;
  }
}
