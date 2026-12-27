import { buildRouteMap } from "@stricli/core";

import { command } from "../command-line/command";
import { directory } from "../command-line/flags";

export const site = buildRouteMap({
  docs: { brief: "The site's icons, images and fonts, and a check of what was built" },
  routes: {
    favicon: command({
      brief: "Draw the favicon at every size",
      flags: {},
      load: async () => (await import("./favicon")).drawFavicon,
    }),
    images: command({
      brief: "Work out placeholders and logo colours for the site's images",
      flags: {},
      load: async () => (await import("./images")).syncSiteImages,
    }),
    fonts: command({
      brief: "Cut the fonts down to the characters and features the site uses",
      flags: {},
      load: async () => (await import("./fonts")).cutFonts,
    }),
    verify: command({
      brief: "Check that a built site is complete and that its headers allow its scripts",
      flags: { site: directory("The built site [default: what the last build wrote]") },
      load: async () => (await import("./verify")).verifySite,
    }),
  },
});
