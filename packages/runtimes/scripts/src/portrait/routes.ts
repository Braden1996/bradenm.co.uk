import { buildRouteMap } from "@stricli/core";
import { z } from "zod";

import { command } from "../command-line/command";

export const portrait = buildRouteMap({
  docs: { brief: "The moving portrait on the About page" },
  routes: {
    dots: command({
      brief: "Match every dot in one frame to its place in the next (needs ffmpeg, takes about two minutes)",
      input: z.object({}),
      load: async () => (await import("./dots")).matchDots,
    }),
    glyphs: command({
      brief: "Cut the sheet of printed marks out of the approved texture",
      input: z.object({}),
      load: async () => (await import("./glyphs")).cutGlyphs,
    }),
    props: command({
      brief: "Draw the fixed matte for the cup and its spoons",
      input: z.object({}),
      load: async () => (await import("./props")).drawProps,
    }),
    silhouette: command({
      brief: "Trace the outline that the letter's words flow around",
      input: z.object({}),
      load: async () => (await import("./silhouette")).traceSilhouette,
    }),
  },
});
