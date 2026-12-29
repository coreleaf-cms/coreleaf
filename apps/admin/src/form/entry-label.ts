import { type Collection, resolveSlugSource } from "@coreleaf/schema";

/**
 * What an entry is called in lists and selectors: its `slugSource` field when
 * that is text and not empty, else its slug. Nothing is added to the contract.
 */
export function entryLabel(
  definition: Collection | undefined,
  entry: { slug: string; values: Record<string, unknown> },
): string {
  const source = definition === undefined ? null : resolveSlugSource(definition);
  const named = source === null ? undefined : entry.values[source];
  return typeof named === "string" && named.trim() !== "" ? named : entry.slug;
}
