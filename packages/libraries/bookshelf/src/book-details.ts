import {
  array,
  object,
  optional,
  safeParse,
  string,
  type ArraySchema,
  type InferOutput,
  type StringSchema,
  type OptionalSchema,
  type ObjectSchema,
} from "valibot";

export const bookDetailsRecordSchema: ObjectSchema<
  {
    readonly title: StringSchema<undefined>;
    readonly author: StringSchema<undefined>;
    readonly description: OptionalSchema<StringSchema<undefined>, undefined>;
    readonly excerptSource: OptionalSchema<StringSchema<undefined>, undefined>;
    readonly firstPublished: OptionalSchema<StringSchema<undefined>, undefined>;
    readonly publisher: OptionalSchema<StringSchema<undefined>, undefined>;
    readonly released: OptionalSchema<StringSchema<undefined>, undefined>;
    readonly pages: OptionalSchema<StringSchema<undefined>, undefined>;
    readonly categories: OptionalSchema<ArraySchema<StringSchema<undefined>, undefined>, undefined>;
    readonly sources: ArraySchema<StringSchema<undefined>, undefined>;
  },
  undefined
> = object({
  title: string(),
  author: string(),
  description: optional(string()),
  excerptSource: optional(string()),
  firstPublished: optional(string()),
  publisher: optional(string()),
  released: optional(string()),
  pages: optional(string()),
  categories: optional(array(string())),
  sources: array(string()),
});
const bookDetailsSchema: ArraySchema<
  ObjectSchema<
    {
      readonly title: StringSchema<undefined>;
      readonly author: StringSchema<undefined>;
      readonly description: OptionalSchema<StringSchema<undefined>, undefined>;
      readonly excerptSource: OptionalSchema<StringSchema<undefined>, undefined>;
      readonly firstPublished: OptionalSchema<StringSchema<undefined>, undefined>;
      readonly publisher: OptionalSchema<StringSchema<undefined>, undefined>;
      readonly released: OptionalSchema<StringSchema<undefined>, undefined>;
      readonly pages: OptionalSchema<StringSchema<undefined>, undefined>;
      readonly categories: OptionalSchema<ArraySchema<StringSchema<undefined>, undefined>, undefined>;
      readonly sources: ArraySchema<StringSchema<undefined>, undefined>;
    },
    undefined
  >,
  undefined
> = array(bookDetailsRecordSchema);

export type BookDetails = InferOutput<typeof bookDetailsSchema>[number];

export function parseBookDetails(text: string): BookDetails[] {
  try {
    const parsed = safeParse(bookDetailsSchema, JSON.parse(text));
    return parsed.success ? parsed.output : [];
  } catch {
    return [];
  }
}
