import type { MigrationStep } from "@coreleaf/db";
import type {
  Collection,
  CollectionInput,
  Field,
  Singleton,
  SingletonInput,
  TaxonomyInput,
} from "@coreleaf/schema";

/** A plugin's content types, as its `plugin.json` declares them (ADR 0044). */
export interface PluginDefinitionSet {
  collections: readonly CollectionInput[];
  taxonomies: readonly TaxonomyInput[];
  singletons: readonly SingletonInput[];
}

/** Every slug a set declares, by kind. */
export function declaredSlugs(
  set: PluginDefinitionSet,
): { kind: "collection" | "singleton" | "taxonomy"; slug: string }[] {
  return [
    ...set.taxonomies.map((t) => ({ kind: "taxonomy" as const, slug: t.slug })),
    ...set.singletons.map((s) => ({ kind: "singleton" as const, slug: s.slug })),
    ...set.collections.map((c) => ({ kind: "collection" as const, slug: c.slug })),
  ];
}

/**
 * How a plugin's definitions change (ADR 0044, expand/contract). `expand`:
 * only what adds (new definitions, new fields), before the new code runs.
 * `contract`: the rest (what is removed or changed in place), once it runs.
 * `full`: everything at once, for a rollback.
 */
export type PluginDefinitionsPhase = "expand" | "contract" | "full";

/**
 * Steps a plugin update cannot take (ADR 0044): a field that changes its type
 * or is renamed. The way is a new field in one version and removing the old
 * one in the next.
 */
export function refusedPluginStep(step: MigrationStep): string | null {
  switch (step.op) {
    case "convertColumn":
    case "moveToJoinTable":
      return `The field "${step.field}" changes its type: a plugin adds a new field in one version and removes the old one in the next`;
    case "renameColumn":
    case "renameTable":
      return `The field "${step.field}" is renamed: a plugin adds a new field in one version and removes the old one in the next`;
    default:
      return null;
  }
}

/** The previous fields with the new ones added, groups included: what `expand` reaches. */
export function expandFields(previous: readonly Field[], next: readonly Field[]): Field[] {
  const result = previous.map((field): Field => {
    const after = next.find((other) => other.name === field.name);
    if (field.type !== "group" || after?.type !== "group") return field;
    const added = after.fields.filter((sub) => !field.fields.some((s) => s.name === sub.name));
    return { ...field, fields: [...field.fields, ...added] };
  });
  for (const field of next) {
    if (!previous.some((other) => other.name === field.name)) result.push(field);
  }
  return result;
}

/** A collection's previous definition with what the next one adds: its fields and taxonomies. */
export function expandCollection(previous: Collection, next: Collection): Collection {
  const taxonomies = [
    ...previous.supports.taxonomies,
    ...next.supports.taxonomies.filter((slug) => !previous.supports.taxonomies.includes(slug)),
  ];
  return {
    ...previous,
    fields: expandFields(previous.fields, next.fields),
    supports: { ...previous.supports, taxonomies },
  };
}

export function expandSingleton(previous: Singleton, next: Singleton): Singleton {
  return { ...previous, fields: expandFields(previous.fields, next.fields) };
}
