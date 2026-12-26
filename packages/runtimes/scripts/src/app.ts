import { buildApplication, buildRouteMap, help, type Application, type CommandContext } from "@stricli/core";

import { bookshelf } from "./bookshelf/routes";
import { measure } from "./measure/routes";
import { portrait } from "./portrait/routes";
import { repo, test } from "./repo/routes";
import { signature } from "./signature/routes";
import { site } from "./site/routes";

/** Every script in the repository. A command loads its own code only when it runs. */
export const app: Application<CommandContext> = buildApplication(
  buildRouteMap({
    docs: { brief: "The scripts of bradenm.co.uk" },
    routes: { ...repo, bookshelf, measure, portrait, signature, site, test },
  }),
  {
    name: "bun cli",
    // Flags are written --debug-port and read as debugPort.
    scanner: { caseStyle: "allow-kebab-for-camel" },
  },
  {
    help: help({
      brief: "Say what a command does and what it takes",
      defaultForRouteMap: true,
      formatting: {
        caseStyle: "convert-camel-to-kebab",
        onlyRequiredInUsageLine: false,
        useAliasInUsageLine: false,
      },
    }),
  },
);
