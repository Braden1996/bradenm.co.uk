import { base, compose } from "@sgt-build/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig(
  compose(base, {
    overrides: [
      {
        // Scripts work through one file, page or request at a time on purpose.
        files: ["packages/runtimes/scripts/**"],
        rules: { "no-await-in-loop": "off" },
      },
    ],
  }),
);
