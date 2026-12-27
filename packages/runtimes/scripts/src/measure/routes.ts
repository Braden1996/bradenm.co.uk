import { buildRouteMap } from "@stricli/core";
import { z } from "zod";

import { command, defaulted, option } from "../command-line/command";
import { directory, port, wholeNumber } from "../command-line/flags";

const builtSite = directory("The built site [default: what the last build wrote]");
const output = directory("Where to write the results [default: the browser tests' artifacts]");
const sitePort = defaulted(port, 4175, "The port to serve the site on");

export const measure = buildRouteMap({
  docs: { brief: "How fast the built site is" },
  routes: {
    budgets: command({
      brief: "Hold the built site to its Lighthouse budgets",
      flags: {
        site: builtSite,
        output,
        port: sitePort,
        debugPort: defaulted(port, 9224, "The port Lighthouse drives the browser through"),
      },
      check: (input) => (input.port === input.debugPort ? "--port and --debug-port must differ" : undefined),
      load: async () => (await import("./budgets")).checkBudgets,
    }),
    render: command({
      brief: "Time when each page paints, settles and answers",
      flags: {
        site: builtSite,
        url: option(z.url({ protocol: /^https?$/ }), "Measure a running site instead of the built one"),
        output,
        samples: defaulted(wholeNumber(1, 100), 5, "How often to measure each page"),
      },
      check: ({ site, url }) => (site && url ? "Choose one of --site and --url" : undefined),
      load: async () => (await import("./render")).measureRender,
    }),
    serve: command({
      brief: "Serve the built site with its real headers",
      flags: { site: builtSite, port: sitePort },
      load: async () => (await import("./serve")).serveSite,
    }),
  },
});
