import { buildCommand, type Command, type CommandContext, type FlagParametersForType } from "@stricli/core";
import { z } from "zod";

interface FlagShape {
  readonly value: z.core.$ZodType;
  readonly fallback: string | number | boolean | undefined;
}

/** What is left of a flag's schema once "may be missing" and "falls back to" are taken off it. */
function unwrap(schema: z.core.$ZodType): FlagShape {
  if (schema instanceof z.ZodOptional) return unwrap(schema.unwrap());
  if (schema instanceof z.ZodDefault) {
    return {
      ...unwrap(schema.unwrap()),
      fallback: z.union([z.string(), z.number(), z.boolean()]).parse(schema.def.defaultValue),
    };
  }
  return { value: schema, fallback: undefined };
}

function describe(schema: z.core.$ZodType, fallback: FlagShape["fallback"]) {
  const description = z.globalRegistry.get(schema)?.description;
  if (!description) throw new Error("Every flag needs a description for its help text");
  return fallback === undefined || fallback === false ? description : `${description} [default: ${String(fallback)}]`;
}

/** Checks one flag as it is read, so that the message names it, and hands its text on for the command's own schema. */
function checked(schema: z.core.$ZodType) {
  return (text: string): string => {
    const result = z.safeParse(schema, text);
    if (!result.success) throw new Error(result.error.issues.map((issue) => issue.message).join("; "));
    return text;
  };
}

function toFlag(schema: z.core.$ZodType) {
  const { value, fallback } = unwrap(schema);
  const brief = describe(schema, fallback);
  if (value instanceof z.ZodBoolean) return { kind: "boolean", brief, optional: true, withNegated: false } as const;
  // The whole schema says whether a flag may be left out, so Stricli lets every one of them through.
  return { kind: "parsed", brief, optional: true, parse: checked(value) } as const;
}

/** Reads a value with its schema, or fails with a message a person can act on. */
export function read<Schema extends z.ZodType>(schema: Schema, value: unknown, name: string): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`${name} is not valid:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/**
 * A command whose flags are one Zod object. The schema is the only place a flag is described: Stricli takes
 * its name, help and shape from it, and the command runs only on what the whole schema has accepted.
 */
export function command<Input extends z.ZodObject>(definition: {
  readonly brief: string;
  readonly input: Input;
  readonly load: () => Promise<(input: z.output<Input>) => void | Promise<void>>;
}): Command<CommandContext> {
  const { brief, input, load } = definition;
  const shape: Readonly<Record<string, z.core.$ZodType>> = input.shape;
  // SAFETY: Stricli takes a flag's kind from a type written by hand. Here its schema decides that, as the command runs.
  const flags = Object.fromEntries(
    Object.entries(shape).map(([name, schema]) => [name, toFlag(schema)]),
  ) as FlagParametersForType<Record<string, unknown>>;
  return buildCommand<Record<string, unknown>>({
    docs: { brief },
    parameters: { flags },
    func: async (given) => {
      const accepted = input.safeParse(given);
      // Stricli prints an error it is handed as one line, and one it catches with its whole stack.
      if (!accepted.success) return new Error(accepted.error.issues.map((issue) => issue.message).join("\n"));
      const run = await load();
      await run(accepted.data);
      return undefined;
    },
  });
}
