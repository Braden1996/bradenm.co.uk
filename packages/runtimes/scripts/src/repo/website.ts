import { paths } from "../command-line/paths";
import { runProgram } from "../command-line/run-program";

export async function startSite(): Promise<void> {
  await runProgram(["bunx", "astro", "dev"], paths.website);
}

/** Astro writes the types of its content collections, which the checks then read. */
export async function syncTypes(): Promise<void> {
  await runProgram(["bunx", "astro", "sync"], paths.website);
}
