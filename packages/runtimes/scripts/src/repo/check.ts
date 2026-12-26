import { paths } from "../command-line/paths";
import { runProgram } from "../command-line/run-program";
import { checkAstroTypes, syncTypes } from "./website";

export async function checkRepository(): Promise<void> {
  await syncTypes();
  await checkAstroTypes();
  await runProgram(["sgt", "check"], paths.root);
  await runProgram(["sgt", "test"], paths.root);
}
