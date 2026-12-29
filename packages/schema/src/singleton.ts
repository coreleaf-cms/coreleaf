import { z } from "zod";
import {
  CollectionSlugSchema,
  documentRules,
  type EntrySchemaOptions,
  FieldSchema,
  fieldsToObject,
} from "./collection.ts";
import { pushDuplicateColumns } from "./internal/columns.ts";

/**
 * Singleton: unique global content (footer, business data, social links).
 * It reuses the field contract of collections, but has no `entries` row, no
 * slug per item and no routing: one row per locale.
 */
export const SingletonSchema = z
  .strictObject({
    slug: CollectionSlugSchema,
    /** Name shown in the admin. */
    label: z.string().min(1),
    /** Help text shown in the admin. */
    description: z.string().optional(),
    fields: z.array(FieldSchema),
  })
  .check((ctx) => {
    pushDuplicateColumns(ctx.value.fields, ["fields"], ctx.issues);
  });

export type SingletonInput = z.input<typeof SingletonSchema>;
export type Singleton = z.output<typeof SingletonSchema>;

/**
 * Zod schema that validates a singleton's data. Singletons have no drafts,
 * so the default mode is `publish`.
 */
export function singletonToSchema(
  singleton: SingletonInput,
  options: EntrySchemaOptions = {},
): z.ZodObject<Record<string, z.ZodType>> {
  const parsed = SingletonSchema.parse(singleton);
  return fieldsToObject(parsed.fields, documentRules(options), options.mode ?? "publish");
}
