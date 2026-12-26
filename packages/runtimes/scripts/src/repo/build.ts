import { syncMetadata } from "../bookshelf/metadata";
import { paths } from "../command-line/paths";
import { runProgram } from "../command-line/run-program";

export async function buildSite({ offline }: { offline: boolean }): Promise<void> {
  await syncMetadata({ offline, quick: true, check: false, refresh: false, retry: false });
  await runProgram(["sgt", "build", "website"], paths.root);
}
