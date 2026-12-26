import { base, compose } from "@sgt-build/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig(
  compose(base, {
    overrides: [
      {
        // Scripts work through one file, page or request at a time on purpose.
        files: ["packages/runtimes/scripts/**", "**/*.mjs"],
        rules: { "no-await-in-loop": "off" },
      },
      {
        // Plain JavaScript carries no types, so rules that read them only see `any`.
        files: ["**/*.mjs"],
        rules: {
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-member-access": "off",
          "typescript/no-unsafe-return": "off",
          "typescript/restrict-plus-operands": "off",
          "typescript/use-unknown-in-catch-callback-variable": "off",
        },
      },
    ],
  }),
);
