import { buildCommand, type Command, type CommandContext, type FlagParametersForType } from "@stricli/core";
import { z } from "zod";

/** Parses one flag string through its Zod schema, throwing a readable single-line error if invalid. */
function parseWith<Output>(schema: z.ZodType<Output, string>): (text: string) => Output {
  return (text: string): Output => {
    const result = schema.safeParse(text);
    if (!result.success) throw new Error(result.error.issues.map((issue) => issue.message).join("; "));
    return result.data;
  };
}

/** An optional CLI flag validated by a Zod schema. */
export function option<Output>(
  schema: z.ZodType<Output, string>,
  brief: string,
): {
  readonly kind: "parsed";
  readonly brief: string;
  readonly optional: true;
  readonly parse: (text: string) => Output;
} {
  return { kind: "parsed", brief, optional: true, parse: parseWith(schema) };
}

/** A CLI flag validated by a Zod schema with a default value when omitted. */
export function defaulted<Output>(
  schema: z.ZodType<Output, string>,
  fallback: string | number,
  brief: string,
): {
  readonly kind: "parsed";
  readonly brief: string;
  readonly optional: false;
  readonly default: string;
  readonly parse: (text: string) => Output;
} {
  return {
    kind: "parsed",
    brief: `${brief} [default: ${String(fallback)}]`,
    optional: false,
    default: String(fallback),
    parse: parseWith(schema),
  };
}

/** Reads a value with its schema, or fails with a message a person can act on. */
export function read<Schema extends z.ZodType>(schema: Schema, value: unknown, name: string): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`${name} is not valid:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/**
 * A command whose flags are typed directly for Stricli and validated per-flag with Zod,
 * with an optional cross-flag check before running.
 */
export function command<const Flags extends Readonly<Partial<Record<keyof Flags, unknown>>>>(definition: {
  readonly brief: string;
  readonly flags: FlagParametersForType<Flags>;
  readonly check?: (input: Flags) => string | undefined;
  readonly load: () => Promise<(input: Flags) => void | Promise<void>>;
}): Command<CommandContext> {
  const { brief, flags, check, load } = definition;
  return buildCommand<Flags>({
    docs: { brief },
    parameters: { flags },
    func: async (given) => {
      const problem = check?.(given);
      // Stricli prints an error it is handed as one line, and one it catches with its whole stack.
      if (problem) return new Error(problem);
      const run = await load();
      await run(given);
      return undefined;
    },
  });
}
