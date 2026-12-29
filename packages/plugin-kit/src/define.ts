import {
  type CmsConfigInput,
  CmsConfigSchema,
  type CollectionInput,
  CollectionSchema,
  type SettingsConfigInput,
  type SingletonInput,
  SingletonSchema,
  type TaxonomyInput,
  TaxonomySchema,
} from "@coreleaf/schema";
import { z } from "zod";

/** A definition that does not satisfy its `@coreleaf/schema` contract. */
export class DefinitionError extends Error {
  readonly issues: z.core.$ZodIssue[];

  constructor(what: string, error: z.ZodError) {
    super(`Invalid ${what}:\n${z.prettifyError(error)}`);
    this.name = "DefinitionError";
    this.issues = error.issues;
  }
}

function check(schema: z.ZodType, input: unknown, what: string): void {
  const result = schema.safeParse(input);
  if (!result.success) throw new DefinitionError(what, result.error);
}

const named = (kind: string, input: { slug?: unknown }) =>
  typeof input.slug === "string" ? `${kind} "${input.slug}"` : kind;

/**
 * Defines a collection. It is validated now and returned as written, so its
 * literal types stay available to `DraftEntryValues` and friends.
 */
export function defineCollection<const T extends CollectionInput>(definition: T): T {
  check(CollectionSchema, definition, named("collection", definition));
  return definition;
}

export function defineSingleton<const T extends SingletonInput>(definition: T): T {
  check(SingletonSchema, definition, named("singleton", definition));
  return definition;
}

export function defineTaxonomy<const T extends TaxonomyInput>(definition: T): T {
  check(TaxonomySchema, definition, named("taxonomy", definition));
  return definition;
}

/**
 * Refuses settings that are not built in. TypeScript alone lets an unknown
 * key through next to a known one; this makes it an error, so a typo in a
 * setting's name is caught in the editor.
 */
export type KnownSettings<T> = T extends { settings: infer S }
  ? { settings: { [K in keyof S]: K extends keyof SettingsConfigInput ? S[K] : never } }
  : unknown;

/**
 * The default export of `cms.config.ts` (ADR 0010, ADR 0016). `settings`
 * is typed with the built-in settings; their values are checked again at
 * boot against the settings registry, which also knows those of plugins.
 */
export function defineConfig<const T extends CmsConfigInput>(config: T & KnownSettings<T>): T {
  check(CmsConfigSchema, config, "cms.config.ts");
  return config;
}
