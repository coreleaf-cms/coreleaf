import { isDeepStrictEqual } from "node:util";
import type { ContentMediaReference } from "@coreleaf/db";
import {
  type ContentRegistry,
  createBaseContentRegistry,
  DocumentSchema,
  type Field,
  type Subfield,
  type Values,
} from "@coreleaf/schema";

/** Rich text in the entries and singletons services (ADR 0022). */

/** The registry whose media attributes count when a service is given none. */
export const baseContent: ContentRegistry = createBaseContentRegistry();

export const richTextFields = (fields: readonly (Field | Subfield)[]): string[] =>
  fields.filter((field) => field.type === "richText").map((field) => field.name);

/** The media the named `richText` fields use, to register them. */
export function contentMedia(
  content: ContentRegistry,
  values: Values,
  names: readonly string[],
): ContentMediaReference[] {
  return names.flatMap((field) => {
    const document = DocumentSchema.safeParse(values[field]);
    return document.success
      ? content.mediaReferences(document.data).map(({ id }) => ({ field, mediaId: id }))
      : [];
  });
}

/**
 * The stored documents the registry does not understand (imported content, a
 * disabled plugin's blocks) that the write leaves as they are: not sent, or
 * sent equal to what is stored. They must not stop the other fields from
 * being saved. A changed document is validated in full, and so is every one
 * when the content is being published: the caller does not ask then.
 */
export function untouchedForeignDocuments(
  fields: readonly (Field | Subfield)[],
  content: ContentRegistry | undefined,
  stored: Values,
  patch: Values,
): string[] {
  if (content === undefined) return [];
  return richTextFields(fields).filter(
    (name) =>
      stored[name] != null &&
      (!(name in patch) || isDeepStrictEqual(patch[name], stored[name])) &&
      !content.documentSchema.safeParse(stored[name]).success,
  );
}

/** The values with each of `names` standing in as an empty document, for validation. */
export function standIn(values: Values, names: readonly string[]): Values {
  const out = { ...values };
  for (const name of names) out[name] = { type: "doc", version: 1, content: [] };
  return out;
}
