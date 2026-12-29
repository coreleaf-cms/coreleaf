import { z } from "zod";
import { type Collection, type Field, isPublicField, resolveSlugSource } from "./collection.ts";
import type { Singleton } from "./singleton.ts";

/**
 * The public shape of a field (phase 3 task 4): what a theme may know of a
 * definition to show its values. Name, label, type and what reading a value
 * needs (a date's mode, a select's options, a relation's target, a group's
 * subfields). Never the admin's configuration, defaults, validation rules nor
 * migration hints: parsing a definition through these schemas drops them.
 */
const base = { name: z.string(), label: z.string(), filterable: z.boolean().optional() };

const PublicSubfieldSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("text") }),
  z.object({
    ...base,
    type: z.literal("number"),
    /** Exact decimal places: the value is a decimal string, shown with exactly these. */
    decimals: z.int().optional(),
  }),
  z.object({ ...base, type: z.literal("boolean") }),
  z.object({ ...base, type: z.literal("date"), mode: z.enum(["date", "datetime"]) }),
  z.object({
    ...base,
    type: z.literal("select"),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
    multiple: z.boolean(),
  }),
  z.object({ ...base, type: z.literal("relation"), to: z.string(), multiple: z.boolean() }),
  z.object({ ...base, type: z.literal("media"), multiple: z.boolean() }),
  z.object({ ...base, type: z.literal("term"), taxonomy: z.string(), multiple: z.boolean() }),
  z.object({ ...base, type: z.literal("url") }),
  z.object({ ...base, type: z.literal("email") }),
  z.object({ ...base, type: z.literal("location") }),
]);

export const PublicFieldSchema = z.discriminatedUnion("type", [
  ...PublicSubfieldSchema.options,
  z.object({ ...base, type: z.literal("richText") }),
  z.object({
    ...base,
    type: z.literal("group"),
    fields: z.array(PublicSubfieldSchema),
    multiple: z.boolean(),
  }),
]);

export type PublicSubfield = z.infer<typeof PublicSubfieldSchema>;
export type PublicField = z.infer<typeof PublicFieldSchema>;

/** The fields of an entry's collection or a singleton, as a theme sees them. */
export interface PublicFields {
  /** The field whose value is the entry's title (its slug source); `null` for singletons and collections without one. */
  readonly titleField: string | null;
  /** In the definition's order. */
  readonly fields: readonly PublicField[];
}

/** A field in its public shape. */
export const publicField = (field: Field): PublicField => PublicFieldSchema.parse(field);

/** The public fields of a collection or a singleton: internal ones are left out (ADR 0043). */
export function publicFields(definition: Collection | Singleton): PublicFields {
  return {
    titleField: "labels" in definition ? resolveSlugSource(definition) : null,
    fields: definition.fields.filter(isPublicField).map(publicField),
  };
}
