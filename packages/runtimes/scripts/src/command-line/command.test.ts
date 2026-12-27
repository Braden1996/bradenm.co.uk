import { describe, expect, test } from "bun:test";

import { buildApplication, buildRouteMap, run, type StricliProcess } from "@stricli/core";
import { z } from "zod";

import { command, defaulted, option } from "./command";
import { toggle, wholeNumber } from "./flags";

interface DrawInput {
  readonly dry: boolean;
  readonly maxCount: number;
  readonly only?: string;
}

/** Types a command line, and answers with what it ran on, what it printed and how it ended. */
async function type(...line: string[]) {
  const ran: DrawInput[] = [];
  let printed = "";
  const stream = {
    write: (text: string) => {
      printed += text;
    },
  };
  const process: StricliProcess = { stdout: stream, stderr: stream };
  const draw = command({
    brief: "Draw",
    flags: {
      dry: toggle("Say what would happen"),
      maxCount: defaulted(wholeNumber(1, 10), 3, "How many"),
      only: option(z.string().min(1), "Which one"),
    },
    check: ({ dry, only }) => (dry && only ? "Choose one of --dry and --only" : undefined),
    load: () =>
      Promise.resolve((given: DrawInput) => {
        ran.push(given);
      }),
  });
  const app = buildApplication(buildRouteMap({ docs: { brief: "Tools" }, routes: { draw } }), {
    name: "tools",
    scanner: { caseStyle: "allow-kebab-for-camel" },
  });
  await run(app, line, { process });
  return { ran, printed, code: process.exitCode };
}

describe("command", () => {
  test("hands the command its flags as the schema reads them", async () => {
    expect((await type("draw")).ran).toEqual([{ dry: false, maxCount: 3 }]);
    expect((await type("draw", "--max-count", "7", "--only", "a")).ran).toEqual([
      { dry: false, maxCount: 7, only: "a" },
    ]);
  });

  test("says which flag was wrong, and runs nothing", async () => {
    for (const value of ["0", "11", "1e1", " 7", "-1", "x"]) {
      const { ran, printed, code } = await type("draw", `--max-count=${value}`);
      expect(ran).toEqual([]);
      expect(printed).toContain("max-count");
      expect(code).not.toBe(0);
    }
  });

  test("refuses flags that do not go together, and flags it does not have", async () => {
    const together = await type("draw", "--dry", "--only", "a");
    expect(together.ran).toEqual([]);
    expect(together.printed).toContain("Choose one of --dry and --only");
    expect(together.code).not.toBe(0);
    expect((await type("draw", "--wet")).ran).toEqual([]);
  });

  test("describes each flag and its default in the help", async () => {
    const { printed } = await type("draw", "--help");
    expect(printed).toContain("How many [default: 3]");
  });
});
