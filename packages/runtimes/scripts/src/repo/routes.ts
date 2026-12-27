import { buildRouteMap } from "@stricli/core";
import { z } from "zod";

import { command, option } from "../command-line/command";
import { toggle } from "../command-line/flags";

function isShard(value: string) {
  const [part = 0, of = 0] = value.split("/").map(Number);
  return part >= 1 && part <= of;
}

/** The commands that act on the whole repository, which need no group of their own. */
export const repo = {
  dev: command({
    brief: "Run the site locally",
    flags: {},
    load: async () => (await import("./website")).startSite,
  }),
  sync: command({
    brief: "Write the types Astro makes from the site's content",
    flags: {},
    load: async () => (await import("./website")).syncTypes,
  }),
  build: command({
    brief: "Bring book details up to date and build the site",
    flags: { offline: toggle("Use only the book details already saved") },
    load: async () => (await import("./build")).buildSite,
  }),
  check: command({
    brief: "Run every check and unit test",
    flags: {},
    load: async () => (await import("./check")).checkRepository,
  }),
};

export const test = buildRouteMap({
  docs: { brief: "Tests that need a built site" },
  routes: {
    browser: command({
      brief: "Test the built site in a browser",
      flags: {
        only: option(
          z.string().regex(/^[\w-]+(?:,[\w-]+)*$/, "Expected test names such as site,bookshelf"),
          "Only these tests, by file name without .e2e.ts, with commas between them",
        ),
        shard: option(
          z
            .string()
            .regex(/^\d+\/\d+$/, "Expected a shard such as 1/3")
            .refine(isShard, "The shard must be one of those it is divided into"),
          "Run one part of the tests, such as 1/3",
        ),
        trace: option(z.enum(["on", "off", "on-first-retry", "retain-on-failure"]), "When to record a trace"),
      },
      load: async () => (await import("./browser-tests")).testInBrowser,
    }),
  },
});
