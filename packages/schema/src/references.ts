import type { Collection, Field, Subfield } from "./collection.ts";
import type { Singleton } from "./singleton.ts";
import type { Taxonomy } from "./taxonomy.ts";

/**
 * References between definitions: `supports.taxonomies`, `term` fields and
 * `relation` fields (also inside groups). They can be circular (a collection
 * that relates to itself, or two collections that relate to each other), so
 * they are checked against the complete set of definitions at once, never one
 * definition at a time (ADR 0013).
 */
export interface Definitions {
  collections: readonly Collection[];
  taxonomies: readonly Taxonomy[];
  singletons: readonly Singleton[];
}

export interface ReferenceIssue {
  kind: "collection" | "singleton";
  /** Slug of the definition that holds the broken reference. */
  slug: string;
  path: (string | number)[];
  message: string;
}

/**
 * Definitions that exist but are not available (disabled or detached, ADR
 * 0016), by slug, with what the message should tell the reader to do.
 */
export interface Unavailable {
  collections?: ReadonlyMap<string, string> | undefined;
  taxonomies?: ReadonlyMap<string, string> | undefined;
}

export function findReferenceIssues(
  definitions: Definitions,
  unavailable: Unavailable = {},
): ReferenceIssue[] {
  const collections = new Set(definitions.collections.map((c) => c.slug));
  const taxonomies = new Set(definitions.taxonomies.map((t) => t.slug));
  const issues: ReferenceIssue[] = [];

  function missing(kind: "collection" | "taxonomy", target: string, holder: string): string {
    const hint = (kind === "collection" ? unavailable.collections : unavailable.taxonomies)?.get(
      target,
    );
    return hint === undefined
      ? `Unknown ${kind}: "${target}"`
      : `${holder} points to the ${kind} "${target}", which ${hint}`;
  }

  function checkFields(
    kind: ReferenceIssue["kind"],
    slug: string,
    fields: readonly (Field | Subfield)[],
    prefix: (string | number)[],
  ): void {
    fields.forEach((field, i) => {
      const path = [...prefix, i];
      if (field.type === "relation" && !collections.has(field.to)) {
        issues.push({
          kind,
          slug,
          path: [...path, "to"],
          message: missing("collection", field.to, `Field "${field.name}"`),
        });
      }
      if (field.type === "term" && !taxonomies.has(field.taxonomy)) {
        issues.push({
          kind,
          slug,
          path: [...path, "taxonomy"],
          message: missing("taxonomy", field.taxonomy, `Field "${field.name}"`),
        });
      }
      if (field.type === "group") checkFields(kind, slug, field.fields, [...path, "fields"]);
    });
  }

  for (const collection of definitions.collections) {
    collection.supports.taxonomies.forEach((taxonomy, i) => {
      if (!taxonomies.has(taxonomy)) {
        issues.push({
          kind: "collection",
          slug: collection.slug,
          path: ["supports", "taxonomies", i],
          message: missing("taxonomy", taxonomy, "supports.taxonomies"),
        });
      }
    });
    checkFields("collection", collection.slug, collection.fields, ["fields"]);
  }
  for (const singleton of definitions.singletons) {
    checkFields("singleton", singleton.slug, singleton.fields, ["fields"]);
  }
  return issues;
}
