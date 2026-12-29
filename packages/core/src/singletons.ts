import { type Database, sessionOf, setSingletonContentMedia, transaction } from "@coreleaf/db";
import {
  type ContentRegistry,
  emptyValues,
  type Singleton,
  singletonToSchema,
  type UpdateSingletonInput,
  UpdateSingletonInputSchema,
  type Values,
  withDefaults,
  withoutInternal,
  withoutNulls,
} from "@coreleaf/schema";
import type { z } from "zod";
import { type AccessOptions, type CapabilityRegistry, createCapabilityRegistry } from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import { ValidationError } from "./errors.ts";
import { resolveLocale } from "./locales.ts";
import type { RegisteredSingleton, SchemaRegistry } from "./registry.ts";
import {
  baseContent,
  contentMedia,
  richTextFields,
  standIn,
  untouchedForeignDocuments,
} from "./rich-text.ts";
import { checkReferences, parse, zodIssues } from "./values.ts";

/** A singleton's data in one locale (ADR 0013). */
export interface SingletonData {
  slug: string;
  locale: string;
  values: Values;
  /** The locale has a stored row. Without one, `values` holds the field defaults. */
  exists: boolean;
  /**
   * The values do not pass the singleton's rules, e.g. a required field added
   * later. The data is still served (ADR 0007).
   */
  invalid: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SingletonsServiceOptions {
  database: Database;
  registry: SchemaRegistry;
  /** Roles and capabilities (ADR 0009). Default: the built-in roles. */
  capabilities?: CapabilityRegistry | undefined;
  /**
   * Validates `richText` documents and says which of their attributes are
   * media. Default: structural validation, and the base nodes' media.
   */
  content?: ContentRegistry | undefined;
  /** Told after each committed change of a singleton (ADR 0028). Default: none. */
  changes?: ChangeEvents | undefined;
  /** Clock, for tests. */
  now?: (() => Date) | undefined;
}

/** Anyone may read singletons; changing them needs `singletons:edit` (ADR 0009). */
export interface SingletonsService {
  /** The data of a locale (default: the site's default locale). */
  get(
    slug: string,
    options: AccessOptions & { locale?: string | undefined },
  ): Promise<SingletonData>;
  /** Changes a locale's data with the publish rules; creates the row the first time. */
  update(slug: string, input: UpdateSingletonInput, options: AccessOptions): Promise<SingletonData>;
}

export function createSingletonsService(options: SingletonsServiceOptions): SingletonsService {
  const { database, registry } = options;
  const content = options.content ?? baseContent;
  const now = options.now ?? (() => new Date());
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const schemas = new WeakMap<Singleton, z.ZodType<Values>>();

  function schemaOf(singleton: Singleton): z.ZodType<Values> {
    let schema = schemas.get(singleton);
    if (schema === undefined) {
      schema = singletonToSchema(singleton, {
        mode: "publish",
        ...(options.content !== undefined && {
          document: options.content.documentSchema,
          publishDocument: options.content.publishDocumentSchema,
        }),
      }) as z.ZodType<Values>;
      schemas.set(singleton, schema);
    }
    return schema;
  }

  async function read(
    registered: RegisteredSingleton,
    locale: string,
    session = sessionOf(database),
  ): Promise<SingletonData> {
    const { singleton } = registered;
    const stored = await registered.repository.get(session, locale);
    const values = stored?.values ?? emptyValues(singleton.fields);
    return {
      slug: singleton.slug,
      locale,
      values,
      exists: stored !== null,
      invalid: !schemaOf(singleton).safeParse(withoutNulls(values)).success,
      createdAt: stored?.createdAt ?? null,
      updatedAt: stored?.updatedAt ?? null,
    };
  }

  return {
    async get(slug, { actor, locale }) {
      const registered = registry.singletons.require(slug);
      const data = await read(registered, await resolveLocale(sessionOf(database), locale));
      // Internal fields only for those who can edit singletons (ADR 0043).
      if (capabilities.can(actor, "singletons:edit")) return data;
      return { ...data, values: withoutInternal(registered.singleton.fields, data.values) };
    },

    async update(slug, rawInput, { actor }) {
      capabilities.require(actor, "singletons:edit", "edit singletons");
      const registered = registry.singletons.require(slug);
      const { singleton } = registered;
      const input = parse(UpdateSingletonInputSchema, rawInput);
      for (const key of Object.keys(input.values)) {
        if (!singleton.fields.some((f) => f.name === key)) {
          throw ValidationError.at(["values", key], "Unknown field", "unrecognized_keys");
        }
      }
      const updated = await transaction(database, async (session) => {
        const locale = await resolveLocale(session, input.locale);
        const stored = await registered.repository.get(session, locale);
        const current = stored?.values ?? withDefaults(singleton.fields, {});
        const merged = withoutNulls({ ...current, ...input.values });
        const kept = untouchedForeignDocuments(
          singleton.fields,
          options.content,
          current,
          input.values,
        );
        const result = schemaOf(singleton).safeParse(standIn(merged, kept));
        if (!result.success) throw new ValidationError(zodIssues(result.error, merged, ["values"]));
        const validated = result.data;
        await checkReferences(session, singleton.fields, validated, content);
        // The first save writes every field, so defaults are stored too.
        const keys = (
          stored === null ? singleton.fields.map((f) => f.name) : Object.keys(input.values)
        ).filter((key) => !kept.includes(key));
        const values: Values = {};
        for (const key of keys) values[key] = validated[key] ?? null;
        await registered.repository.save(session, locale, values, now().toISOString());
        const touched = richTextFields(singleton.fields).filter((name) => keys.includes(name));
        await setSingletonContentMedia(
          session,
          registered.tables,
          locale,
          touched,
          contentMedia(content, values, touched),
        );
        return read(registered, locale, session);
      });
      options.changes?.emit("singleton:changed", { slug });
      return updated;
    },
  };
}
