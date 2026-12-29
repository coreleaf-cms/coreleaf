import { z } from "zod";
import type { Collection, Subfield } from "./collection.ts";
import { PublicMediaSchema } from "./public-media.ts";

/**
 * The SEO group (ADR 0048): a contract by shape, not by collection. Any
 * collection with a public top-level `group` named `seo` holding the text
 * fields `title` and `description` (and optionally the media field `image`)
 * has one; a plugin reads it on any of them, the bundled ones or Commerce's
 * products alike.
 */
export const SEO_GROUP = "seo";

/** The subfields of the SEO group, when the collection has one of that shape; else `null`. */
export function seoGroupOf(
  collection: Pick<Collection, "fields">,
): { title: Subfield; description: Subfield; image: Subfield | null } | null {
  const group = collection.fields.find((f) => f.name === SEO_GROUP);
  if (group === undefined || group.type !== "group" || group.public === false) return null;
  const sub = (name: string, type: Subfield["type"]) => {
    const field = group.fields.find((f) => f.name === name);
    return field !== undefined && field.type === type && field.public !== false ? field : null;
  };
  const title = sub("title", "text");
  const description = sub("description", "text");
  if (title === null || description === null) return null;
  return { title, description, image: sub("image", "media") };
}

/** An entry's SEO group, resolved: empty texts are `null`, the image is its published media. */
export const EntrySeoSchema = z.strictObject({
  title: z.string().nullable(),
  description: z.string().nullable(),
  image: PublicMediaSchema.nullable(),
});

export type EntrySeo = z.infer<typeof EntrySeoSchema>;
