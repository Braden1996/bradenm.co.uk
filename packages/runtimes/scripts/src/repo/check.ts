import { paths } from "../command-line/paths";
import { runProgram } from "../command-line/run-program";
import { syncTypes } from "./website";

export async function checkRepository(): Promise<void> {
  await syncTypes();
  await runProgram(["sgt", "check"], paths.root);
  await runProgram(["sgt", "test"], paths.root);
}
