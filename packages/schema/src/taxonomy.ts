import { z } from "zod";
import { CollectionSlugSchema } from "./collection.ts";

/**
 * Taxonomy: a set of terms shared across collections. Hierarchical
 * taxonomies (like categories) let terms have a parent; flat ones (like tags)
 * do not.
 */
export const TaxonomySchema = z.strictObject({
  slug: CollectionSlugSchema,
  labels: z.strictObject({
    singular: z.string().min(1),
    plural: z.string().min(1),
  }),
  description: z.string().optional(),
  hierarchical: z.boolean().default(false),
  /**
   * Each term has a public page at `/<taxonomy>/<term slug>`, flat in
   * hierarchical taxonomies too (ADR 0027). `false`: an internal taxonomy
   * without public URLs. A taxonomy whose slug is a reserved prefix
   * (`media`) gets no term pages: the core refuses it in the admin and
   * starts with a notice when it comes from code or an older site.
   */
  routing: z.boolean().default(true),
});

export type TaxonomyInput = z.input<typeof TaxonomySchema>;
export type Taxonomy = z.output<typeof TaxonomySchema>;

/** The public path of a term, or `null` when its taxonomy has no routes (ADR 0027). */
export function termPathOf(
  taxonomy: Pick<Taxonomy, "slug" | "routing">,
  termSlug: string,
): string | null {
  return taxonomy.routing ? `/${taxonomy.slug}/${termSlug}` : null;
}
