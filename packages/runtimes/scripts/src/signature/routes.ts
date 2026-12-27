import { buildRouteMap } from "@stricli/core";

import { command } from "../command-line/command";
import { directory } from "../command-line/flags";

export const signature = buildRouteMap({
  docs: { brief: "The signature's lettering and landscape, and the dog beside it" },
  routes: {
    layers: command({
      brief: "Separate the lettering and the landscape",
      flags: {},
      load: async () => (await import("./layers")).exportLayers,
    }),
    dog: command({
      brief: "Cut the dog's drawings into the sheets the site animates",
      flags: {},
      load: async () => (await import("./dog")).exportDog,
    }),
    motion: command({
      brief: "Measure how the dog's drawings turn into each other",
      flags: { output: directory("Where to write the measurements [default: the site]") },
      load: async () => (await import("./motion/write")).measureMotion,
    }),
  },
});
