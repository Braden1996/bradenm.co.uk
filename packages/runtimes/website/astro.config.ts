import { fileURLToPath } from "node:url";

import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://bradenm.co.uk",
  output: "static",
  compressHTML: true,
  build: {
    // Each route's styles compress to about 6 KiB. Deliver them with the HTML
    // so both direct visits and fetched rooms can paint without another round trip.
    inlineStylesheets: "always",
  },
  vite: {
    define: {
      "import.meta.env.SITE_ROOT": JSON.stringify(fileURLToPath(new URL("./", import.meta.url))),
    },
    build: {
      // Media remains independently cacheable, including small SVG assets.
      assetsInlineLimit: 0,
    },
  },
});
