import { buildRouteMap } from "@stricli/core";
import { z } from "zod";

import { command } from "../command-line/command";
import { toggle, wholeNumber } from "../command-line/flags";

const onlyTitles = z.string().trim().min(1, "Name part of a title").optional();

export const bookshelf = buildRouteMap({
  docs: { brief: "Book details, covers and drawn books" },
  routes: {
    metadata: command({
      brief: "Look up what each book is about",
      input: z
        .object({
          offline: toggle("Rebuild from the saved records, with no lookups"),
          check: toggle("Change nothing, and fail if the published details are out of date"),
          refresh: toggle("Look every title up again"),
          retry: toggle("Look up again the titles that failed or found no match"),
          quick: toggle("Stop looking titles up after a short time"),
        })
        .refine(({ offline, check, refresh, retry }) => !((offline || check) && (refresh || retry)), {
          error: "--offline and --check make no lookups, so they cannot go with --refresh or --retry",
        }),
      load: async () => (await import("./metadata")).syncMetadata,
    }),
    covers: command({
      brief: "Fetch missing covers and cut their smaller sizes",
      input: z
        .object({
          force: toggle("Search again for every cover, which can change an edition"),
          upgrade: toggle("Fetch every cover again from the source it came from"),
          only: onlyTitles.describe("With --force or --upgrade, only titles that contain this"),
        })
        .refine(({ force, upgrade }) => !(force && upgrade), { error: "Choose one of --force and --upgrade" })
        .refine(({ force, upgrade, only }) => !only || force || upgrade, {
          error: "--only chooses what to fetch again, so it needs --force or --upgrade",
        }),
      load: async () => (await import("./covers/sync")).syncCovers,
    }),
    enhance: command({
      brief: "Redraw small cover scans and develop dim ones",
      input: z.object({ only: onlyTitles.describe("Only titles that contain this") }),
      load: async () => (await import("./covers/enhance")).enhanceCovers,
    }),
    atlas: command({
      brief: "Draw every book for the shelf and the table",
      input: z
        .object({
          check: toggle("Change nothing, and fail if the drawn books are out of date"),
          limit: wholeNumber(1, 1000)
            .optional()
            .describe("Draw only this many, to look at, and leave the site's own alone"),
        })
        .refine(({ check, limit }) => !check || limit === undefined, {
          error: "--check draws nothing, so it cannot go with --limit",
        }),
      load: async () => (await import("./atlas/sync")).syncAtlas,
    }),
  },
});
