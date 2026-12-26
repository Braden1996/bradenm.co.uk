import { buildRouteMap } from "@stricli/core";
import { z } from "zod";

import { command } from "../command-line/command";
import { directory, port, wholeNumber } from "../command-line/flags";

const builtSite = directory("The built site [default: what the last build wrote]");
const output = directory("Where to write the results [default: the browser tests' artifacts]");
const sitePort = port.default(4175).describe("The port to serve the site on");

export const measure = buildRouteMap({
  docs: { brief: "How fast the built site is" },
  routes: {
    budgets: command({
      brief: "Hold the built site to its Lighthouse budgets",
      input: z
        .object({
          site: builtSite,
          output,
          port: sitePort,
          debugPort: port.default(9224).describe("The port Lighthouse drives the browser through"),
        })
        .refine((input) => input.port !== input.debugPort, { error: "--port and --debug-port must differ" }),
      load: async () => (await import("./budgets")).checkBudgets,
    }),
    render: command({
      brief: "Time when each page paints, settles and answers",
      input: z
        .object({
          site: builtSite,
          url: z
            .url({ protocol: /^https?$/ })
            .optional()
            .describe("Measure a running site instead of the built one"),
          output,
          samples: wholeNumber(1, 100).default(5).describe("How often to measure each page"),
        })
        .refine(({ site, url }) => !(site && url), { error: "Choose one of --site and --url" }),
      load: async () => (await import("./render")).measureRender,
    }),
    serve: command({
      brief: "Serve the built site with its real headers",
      input: z.object({ site: builtSite, port: sitePort }),
      load: async () => (await import("./serve")).serveSite,
    }),
  },
});
