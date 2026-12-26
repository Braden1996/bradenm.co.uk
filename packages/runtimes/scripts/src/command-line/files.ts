import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import type { z } from "zod";

import { read } from "./command";

/** A JSON file, checked against its schema before anything uses it. */
export async function readJson<Schema extends z.ZodType>(file: string, schema: Schema): Promise<z.output<Schema>> {
  return read(schema, JSON.parse(await readFile(file, "utf8")), path.basename(file));
}

export function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Writes beside the file and then renames, so that a stopped script never leaves half of one. */
export async function replaceFile(file: string, content: string | Uint8Array): Promise<void> {
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

/** The short hash that names a published file after its content. */
export function fingerprint(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 12);
}

export function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
