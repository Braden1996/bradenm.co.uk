import { z } from "zod";

import { option } from "./command";

/** A switch that is off unless it is given. */
export function toggle(brief: string): {
  readonly kind: "boolean";
  readonly brief: string;
  readonly default: false;
  readonly withNegated: false;
} {
  return { kind: "boolean", brief, default: false, withNegated: false };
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
export function directory(brief: string): ReturnType<typeof option<string>> {
  return option(z.string().trim().min(1, "Name a directory"), brief);
}
