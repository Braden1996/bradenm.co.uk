import { buildRouteMap } from "@stricli/core";
import { z } from "zod";

import { command } from "../command-line/command";
import { directory } from "../command-line/flags";

export const portrait = buildRouteMap({
  docs: { brief: "The portrait's dots, from a photo to what the site grows them from" },
  routes: {
    prepare: command({
      brief: "Turn a photo into the small pictures that the dots are grown from",
      input: z.object({
        photo: z
          .string()
          .trim()
          .min(1, "Name a photo")
          .optional()
          .describe("Any photo of someone, who then stands there without a story [default: the site's own portrait]"),
        output: directory("Where to write the pictures [default: the site]"),
      }),
      load: async () => (await import("./prepare")).preparePortrait,
    }),
    poster: command({
      brief: "Draw the still that the page shows before the dots can move",
      input: z.object({
        pictures: directory("Where `portrait prepare` wrote its pictures [default: the site]"),
        output: directory("Where to write the still [default: the site]"),
      }),
      load: async () => (await import("./poster")).drawPoster,
    }),
  },
});
