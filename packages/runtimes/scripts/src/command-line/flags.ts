import { z } from "zod";

/** A switch that is off unless it is given. */
export function toggle(description: string): z.ZodDefault<z.ZodBoolean> {
  return z.boolean().default(false).describe(description);
}

/** A whole number within limits, read from its digits alone: `1e3`, ` 7` and an empty value are refused. */
export function wholeNumber(minimum: number, maximum: number): z.ZodType<number, string> {
  return z
    .string()
    .regex(/^\d+$/, `Expected a whole number from ${minimum} to ${maximum}`)
    .transform(Number)
    .pipe(z.int().min(minimum).max(maximum));
}

export const port: z.ZodType<number, string> = wholeNumber(1, 65_535);

/** A path, taken from where the command was typed. */
export function directory(description: string): z.ZodOptional<z.ZodString> {
  return z.string().trim().min(1, "Name a directory").optional().describe(description);
}
