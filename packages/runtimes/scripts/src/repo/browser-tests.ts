import { paths } from "../command-line/paths";
import { runProgram } from "../command-line/run-program";

interface BrowserTests {
  readonly only?: string | undefined;
  readonly shard?: string | undefined;
  readonly trace?: string | undefined;
}

export async function testInBrowser({ only, shard, trace }: BrowserTests): Promise<void> {
  const command = ["bunx", "playwright", "test"];
  for (const name of only?.split(",") ?? []) command.push(`src/${name}.e2e.ts`);
  if (shard) command.push(`--shard=${shard}`);
  if (trace) command.push(`--trace=${trace}`);
  await runProgram(command, paths.browserTests);
}
