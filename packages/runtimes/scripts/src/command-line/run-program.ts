/** Runs another program in the foreground, and fails when it does. */
export async function runProgram(command: string[], directory: string): Promise<void> {
  const child = Bun.spawn(command, { cwd: directory, stdio: ["inherit", "inherit", "inherit"] });
  const code = await child.exited;
  if (code !== 0) throw new Error(`\`${command.join(" ")}\` stopped with code ${code}`);
}
