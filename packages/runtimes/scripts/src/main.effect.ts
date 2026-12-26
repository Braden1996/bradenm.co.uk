import { run, type StricliProcess } from "@stricli/core";

import { app } from "./app";

const { stdout, stderr, env } = process;
const context: { process: StricliProcess } = { process: { stdout, stderr, env } };
await run(app, process.argv.slice(2), context);
process.exitCode = context.process.exitCode;
