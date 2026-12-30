import {
  type Database,
  getMediaByIds,
  publicTermsByIds,
  publishedNeighborIds,
  sessionOf,
  termIdsBySlug,
} from "@coreleaf/db";
import {
  DEFAULT_ENTRY_ORDER,
  type EntryOrder,
  QUERY_LIMITS,
  type Queries,
  type QueryDescriptor,
  QueryDescriptorSchema,
} from "@coreleaf/plugin-kit";
import {
  type Collection,
  type ContentRegistry,
  DocumentSchema,
  type Field,
  hasManualOrder,
  type PublicMedia,
  type PublicTerm,
  resolveSlugSource,
  type Subfield,
  type Values,
} from "@coreleaf/schema";
import { ANONYMOUS_ACTOR } from "./access.ts";
import type { EntriesService, Entry } from "./entries.ts";
import { ValidationError } from "./errors.ts";
import type { MediaService } from "./media.ts";
import type { MenusService } from "./menus.ts";
import type { SchemaRegistry } from "./registry.ts";
import { baseContent } from "./rich-text.ts";
import type { SingletonsService } from "./singletons.ts";
import type { TermsService } from "./terms.ts";

/**
 * Template data (ADR 0027, phase 3 task 3b): runs the queries a template or
 * the layout declares, with the visitor's access, in the public API's shape.
 * A definition that does not exist gives an empty result, never an error:
 * collections change at runtime and a theme cannot assume them.
 */

/** What the template data needs of an entry in the public API's shape. */
export interface PublicEntryShape {
  readonly id: string;
  readonly collection: string;
  readonly values: Values;
  /** The term ids assigned per taxonomy (`supports.taxonomies`). */
  readonly terms?: Readonly<Record<string, readonly string[]>>;
}

/** Fields and values whose media a page shows: an entry's or a singleton's. */
export interface MediaSource {
  readonly fields: readonly Field[];
  readonly values: Values;
}

export interface TemplateDataOptions {
  database: Database;
  registry: SchemaRegistry;
  entries: EntriesService;
  singletons: SingletonsService;
  terms: TermsService;
  menus: MenusService;
  media: Pick<MediaService, "publicOf">;
  /** An entry in the public API's shape: its author as a public profile, its route. */
  respond(entry: Entry): Promise<PublicEntryShape>;
  /** The site's locale: the one listings and singletons are read in. */
  locale(): Promise<string>;
  /** Says which attributes of rich text nodes are media. Default: the base nodes'. */
  content?: ContentRegistry | undefined;
}

/** Something the core worked around while running a page's queries; System shows it. */
export interface TemplateDataNotice {
  code: "limit_cut" | "order_unavailable" | "filter_unavailable";
  /** `template.<name>` or `layout.<name>`. */
  query: string;
  message: string;
}

/**
 * More queries than a template may declare, found at runtime on a route the
 * activation's probe did not cover: the page is not rendered (ADR 0027).
 * Dropping the extra queries would cache a page with missing data.
 */
export class TemplateQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateQueryError";
  }
}

export interface RunQueriesOptions {
  where: "template" | "layout";
  /**
   * The page of `?page` when the paginated query owns it (a route that is
   * not a listing). `null`: a paginated query runs as its first page.
   */
  page: number | null;
  /**
   * The entry the page shows, for a query's `related` filter `"to": "page"`;
   * none on a listing, where such a query lists nothing.
   */
  entry?: { readonly id: string; readonly collection: string } | null | undefined;
}

/** An entry with its terms by taxonomy, each with its page (ADR 0027, amended). */
export type WithTerms<T> = T & { readonly assignedTerms: Record<string, PublicTerm[]> };

/** The entry a page shows, for its neighbors: published, with its date. */
export interface NeighborsOf {
  readonly id: string;
  readonly collection: string;
  readonly locale: string;
  readonly publishedAt: string | null;
}

export interface QueryRun {
  /** The results, by the query's name. */
  data: Record<string, unknown>;
  /** The tags of every query, for the page cache (ADR 0028). */
  tags: string[];
  /** The media ids of every entry and singleton in the results, expanded entries included. */
  media: string[];
  /** The paginated query that owns `?page`, with its number of pages. */
  paginated: { query: string; pages: number } | null;
  notices: TemplateDataNotice[];
  /**
   * The rich text the results render: of an `entry` or a `singleton` result,
   * its public fields', so the page loads the data of their
   * plugins' blocks (ADR 0036, amended). Summaries carry no rich text.
   */
  documents: ShownDocument[];
}

/** A rich text document a page shows, and where it is (for System's notices). */
export interface ShownDocument {
  /** `entry:<id>` or `singleton:<slug>`. */
  readonly source: string;
  /** The field's name. */
  readonly field: string;
  readonly document: unknown;
}

/** The rich text values of `values`, by the fields that declare them (groups hold none). */
export function richTextsOf(
  fields: readonly (Field | Subfield)[],
  values: Values,
  source: string,
  into: ShownDocument[],
): void {
  for (const field of fields) {
    const value = values[field.name];
    if (field.type === "richText" && value !== null && value !== undefined) {
      into.push({ source, field: field.name, document: value });
    }
  }
}

export interface TemplateData {
  run(queries: Queries, options: RunQueriesOptions): Promise<QueryRun>;
  /** The media ids of an entry in the public API's shape, its `expanded` entries included. */
  mediaOfEntry(entry: PublicEntryShape): string[];
  /**
   * The route's own entry with every first-level relation field expanded
   * (published targets only, one query per target collection), and the
   * `entry:<id>` tags of the targets. Every template gets it, and the base
   * theme's fields list shows them.
   */
  expandRoute(entry: PublicEntryShape): Promise<{ entry: PublicEntryShape; tags: string[] }>;
  /** The media a page shows, in one query; ids without a media item are left out. */
  resolveMedia(ids: Iterable<string>): Promise<Map<string, PublicMedia>>;
  /**
   * The terms assigned to entries through their collections' taxonomies,
   * every entry's in one query, in each entry's order; each term adds its
   * `term:<id>` (ADR 0027, amended).
   */
  withTerms<T extends PublicEntryShape>(
    items: readonly T[],
  ): Promise<{ items: WithTerms<T>[]; tags: string[] }>;
  /**
   * The published entries of its collection and locale just before and just
   * after an entry, by date then id; `null` at either end and in a
   * hierarchical collection. Its tag is `collection:<slug>`: any publishing,
   * unpublishing, deleting or redating in it may change them.
   */
  neighbors(entry: NeighborsOf): Promise<{
    previous: PublicEntryShape | null;
    next: PublicEntryShape | null;
    tags: string[];
  }>;
}

/** The ids held by a media field's value: one, a list, or none. */
const idsOf = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string")
      : [];

export function createTemplateData(options: TemplateDataOptions): TemplateData {
  const { registry, entries } = options;
  const session = () => sessionOf(options.database);
  const content = options.content ?? baseContent;

  function mediaOf(source: MediaSource, into: Set<string>): void {
    const visit = (fields: readonly (Field | Subfield)[], values: Values) => {
      for (const field of fields) {
        const value = values[field.name];
        if (field.type === "media") for (const id of idsOf(value)) into.add(id);
        if (field.type === "richText") {
          const document = DocumentSchema.safeParse(value);
          if (document.success) {
            for (const { id } of content.mediaReferences(document.data)) into.add(id);
          }
        }
        if (field.type === "group") {
          const items = Array.isArray(value) ? value : [value];
          for (const item of items) {
            if (item !== null && typeof item === "object") visit(field.fields, item as Values);
          }
        }
      }
    };
    visit(source.fields, source.values);
  }

  function mediaOfEntry(entry: PublicEntryShape): string[] {
    const into = new Set<string>();
    const add = (one: PublicEntryShape) => {
      const fields = registry.collections.get(one.collection)?.collection.fields;
      if (fields !== undefined) mediaOf({ fields, values: one.values }, into);
    };
    add(entry);
    const expanded = (entry as { expanded?: Record<string, unknown> }).expanded ?? {};
    for (const value of Object.values(expanded)) {
      for (const one of Array.isArray(value) ? value : [value]) {
        if (one !== null && typeof one === "object") add(one as PublicEntryShape);
      }
    }
    return [...into];
  }

  /** The order a query asked for, or the default when the collection cannot sort that way. */
  function orderFor(collection: Collection, order: EntryOrder): EntryOrder | null {
    if (order.by === "position" && !hasManualOrder(collection)) return null;
    if (order.by === "title" && resolveSlugSource(collection) === null) return null;
    return order;
  }

  /** Pages that show an entry show its author's name: `user:<id>` (ADR 0028). */
  function authored(entries: readonly Entry[], tags: Set<string>): void {
    for (const entry of entries) if (entry.author !== null) tags.add(`user:${entry.author}`);
  }

  /** Published entries by id, in one query per target collection. */
  async function published(
    collection: string,
    ids: readonly string[],
    tags: Set<string>,
  ): Promise<Map<string, PublicEntryShape>> {
    const found = new Map<string, PublicEntryShape>();
    // A relation to content that is not served expands to `null`, like a draft (ADR 0044).
    if (ids.length === 0 || !registry.isServed("collection", collection)) return found;
    const { items } = await entries.list(
      collection,
      { ids: [...new Set(ids)], status: ["published"], limit: ids.length },
      { actor: ANONYMOUS_ACTOR },
    );
    authored(items, tags);
    for (const entry of items) found.set(entry.id, await options.respond(entry));
    return found;
  }

  /**
   * Adds `expanded` beside `values`: first-level relation fields only, not
   * expanded in turn. The ids of every field go in one query per target
   * collection.
   */
  async function expand(
    collection: Collection,
    items: PublicEntryShape[],
    fields: readonly string[],
    tags: Set<string>,
  ): Promise<PublicEntryShape[]> {
    if (fields.length === 0) return items;
    const expanded = items.map(() => ({}) as Record<string, unknown>);
    const relations: { name: string; to: string; multiple: boolean; ids: string[][] }[] = [];
    for (const name of fields) {
      const field = collection.fields.find((f) => f.name === name);
      if (field?.type !== "relation") {
        for (const into of expanded) into[name] = null;
        continue;
      }
      const ids = items.map((item) => idsOf(item.values[name]));
      relations.push({ name, to: field.to, multiple: field.multiple, ids });
    }
    const targets = new Map<string, string[]>();
    for (const { to, ids } of relations)
      targets.set(to, [...(targets.get(to) ?? []), ...ids.flat()]);
    const found = new Map<string, Map<string, PublicEntryShape>>();
    for (const [to, ids] of targets) {
      const entries = await published(to, ids, tags);
      for (const entry of entries.values()) tags.add(`entry:${entry.id}`);
      found.set(to, entries);
    }
    for (const { name, to, multiple, ids } of relations) {
      const of = found.get(to);
      items.forEach((_, i) => {
        const list = (ids[i] ?? []).flatMap((id) => of?.get(id) ?? []);
        const into = expanded[i];
        if (into !== undefined) into[name] = multiple ? list : (list[0] ?? null);
      });
    }
    return items.map((item, i) => ({ ...item, expanded: expanded[i] ?? {} }));
  }

  /**
   * The terms of an entry's term fields and those assigned through its
   * collection's taxonomies, in one query for all their ids, with their
   * path in the site's locale. Each adds its `term:<id>`.
   */
  async function termsOfEntry(
    collection: Collection,
    entry: PublicEntryShape,
    tags: Set<string>,
  ): Promise<{
    expandedTerms: Record<string, PublicTerm | PublicTerm[] | null>;
    assignedTerms: Record<string, PublicTerm[]>;
  }> {
    const fields = collection.fields.filter((field) => field.type === "term");
    const taxonomies = collection.supports.taxonomies.filter((slug) =>
      registry.isServed("taxonomy", slug),
    );
    const assigned = entry.terms ?? {};
    const ids = [
      ...fields.flatMap((field) => idsOf(entry.values[field.name])),
      ...taxonomies.flatMap((slug) => assigned[slug] ?? []),
    ];
    const found = new Map<string, { taxonomy: string; term: PublicTerm }>();
    if (ids.length > 0) {
      for (const row of await publicTermsByIds(session(), ids, await options.locale())) {
        tags.add(`term:${row.id}`);
        found.set(row.id, {
          taxonomy: row.taxonomy,
          term: {
            id: row.id,
            name: row.name,
            slug: row.slug,
            route: row.path === null ? null : { path: row.path },
          },
        });
      }
    }
    // In the order the entry holds them; a term of another taxonomy is not one of the field's.
    const termsOf = (list: readonly string[], taxonomy: string) =>
      list.flatMap((id) => {
        const hit = found.get(id);
        return hit === undefined || hit.taxonomy !== taxonomy ? [] : [hit.term];
      });
    const expandedTerms: Record<string, PublicTerm | PublicTerm[] | null> = {};
    for (const field of fields) {
      const list = termsOf(idsOf(entry.values[field.name]), field.taxonomy);
      expandedTerms[field.name] = field.multiple ? list : (list[0] ?? null);
    }
    const assignedTerms: Record<string, PublicTerm[]> = {};
    for (const slug of taxonomies) assignedTerms[slug] = termsOf(assigned[slug] ?? [], slug);
    return { expandedTerms, assignedTerms };
  }

  /** `withTerms`: the assigned terms of many entries, in one query for all their ids. */
  async function assignedTermsOf<T extends PublicEntryShape>(
    items: readonly T[],
    tags: Set<string>,
  ): Promise<WithTerms<T>[]> {
    const taxonomiesOf = (collection: string): string[] =>
      (registry.collections.get(collection)?.collection.supports.taxonomies ?? []).filter((slug) =>
        registry.isServed("taxonomy", slug),
      );
    const ids = items.flatMap((item) =>
      taxonomiesOf(item.collection).flatMap((slug) => item.terms?.[slug] ?? []),
    );
    const found = new Map<string, { taxonomy: string; term: PublicTerm }>();
    if (ids.length > 0) {
      for (const row of await publicTermsByIds(session(), ids, await options.locale())) {
        tags.add(`term:${row.id}`);
        found.set(row.id, {
          taxonomy: row.taxonomy,
          term: {
            id: row.id,
            name: row.name,
            slug: row.slug,
            route: row.path === null ? null : { path: row.path },
          },
        });
      }
    }
    return items.map((item) => {
      const assignedTerms: Record<string, PublicTerm[]> = {};
      for (const slug of taxonomiesOf(item.collection)) {
        assignedTerms[slug] = (item.terms?.[slug] ?? []).flatMap((id) => {
          const hit = found.get(id);
          return hit === undefined || hit.taxonomy !== slug ? [] : [hit.term];
        });
      }
      return { ...item, assignedTerms };
    });
  }

  /**
   * Adds `expandedTerms` beside `values` for the term fields `names`: the ids
   * of every item in one query, each term adding its `term:<id>`.
   */
  async function expandTerms(
    collection: Collection,
    items: PublicEntryShape[],
    names: readonly string[],
    tags: Set<string>,
  ): Promise<PublicEntryShape[]> {
    const fields = collection.fields.filter(
      (field): field is Extract<Field, { type: "term" }> =>
        field.type === "term" && names.includes(field.name),
    );
    if (fields.length === 0) return items;
    const ids = [
      ...new Set(items.flatMap((item) => fields.flatMap((f) => idsOf(item.values[f.name])))),
    ];
    const found = new Map<string, { taxonomy: string; term: PublicTerm }>();
    if (ids.length > 0) {
      for (const row of await publicTermsByIds(session(), ids, await options.locale())) {
        tags.add(`term:${row.id}`);
        found.set(row.id, {
          taxonomy: row.taxonomy,
          term: {
            id: row.id,
            name: row.name,
            slug: row.slug,
            route: row.path === null ? null : { path: row.path },
          },
        });
      }
    }
    return items.map((item) => {
      const expandedTerms: Record<string, PublicTerm | PublicTerm[] | null> = {};
      for (const field of fields) {
        const list = idsOf(item.values[field.name]).flatMap((id) => {
          const hit = found.get(id);
          return hit === undefined || hit.taxonomy !== field.taxonomy ? [] : [hit.term];
        });
        expandedTerms[field.name] = field.multiple ? list : (list[0] ?? null);
      }
      return { ...item, expandedTerms };
    });
  }

  async function termSets(terms: Readonly<Record<string, readonly string[]>>): Promise<string[][]> {
    const sets: string[][] = [];
    for (const [taxonomy, slugs] of Object.entries(terms)) {
      const ids = await termIdsBySlug(session(), taxonomy, slugs);
      sets.push([...ids.values()]);
    }
    return sets;
  }

  type Ran = { value: unknown; pages?: number };

  /**
   * A query's `related` filters as ids per field; `null` when one names no
   * entry (the page shows none, or the slug is not published): nothing matches.
   */
  async function relatedIds(
    name: string,
    collection: Collection,
    related: Extract<QueryDescriptor, { kind: "entries" }>["related"],
    current: RunQueriesOptions["entry"],
    tags: Set<string>,
    notices: TemplateDataNotice[],
  ): Promise<{ field: string; ids: string[] }[] | null> {
    const found: { field: string; ids: string[] }[] = [];
    for (const { field: fieldName, to } of related) {
      const field = collection.fields.find((field) => field.name === fieldName);
      if (field?.type !== "relation" || field.public === false) {
        notices.push({
          code: "filter_unavailable",
          query: name,
          message: `The query "${name}" filters "${collection.slug}" by ${fieldName}, which is not one of its public relation fields; it lists nothing`,
        });
        return null;
      }
      let id: string | null = null;
      if (to === "page") {
        id = current?.collection === field.to ? current.id : null;
      } else if ("id" in to) {
        id = to.id;
      } else {
        tags.add(`collection:${field.to}`);
        if (registry.collections.get(field.to) === undefined) return null;
        const { items } = await entries.list(
          field.to,
          { status: ["published"], limit: 1, slug: to.slug, locale: await options.locale() },
          { actor: ANONYMOUS_ACTOR },
        );
        id = items[0]?.id ?? null;
      }
      if (id === null) return null;
      found.push({ field: fieldName, ids: [id] });
    }
    return found;
  }

  async function runOne(
    name: string,
    query: QueryDescriptor,
    page: number | null,
    current: RunQueriesOptions["entry"],
    tags: Set<string>,
    notices: TemplateDataNotice[],
  ): Promise<Ran> {
    switch (query.kind) {
      case "entries": {
        tags.add(`collection:${query.collection}`);
        const number = query.paginate && page !== null ? page : 1;
        const empty = query.paginate
          ? { value: { items: [], page: number, pages: 1, total: 0 }, pages: 1 }
          : { value: [] };
        const registered = registry.collections.get(query.collection);
        if (registered === undefined || !registry.isServed("collection", query.collection)) {
          return empty;
        }
        for (const field of registered.collection.fields)
          if (
            field.type === "term" &&
            field.filterable === true &&
            Object.hasOwn(query.filters ?? {}, `filter.${field.name}`)
          )
            tags.add(`taxonomy:${field.taxonomy}`);
        let limit = query.limit;
        if (limit > QUERY_LIMITS.limit) {
          notices.push({
            code: "limit_cut",
            query: name,
            message: `The query "${name}" asks for ${limit} entries; it got ${QUERY_LIMITS.limit}, the most a query may list`,
          });
          limit = QUERY_LIMITS.limit;
        }
        let order = orderFor(registered.collection, query.order);
        if (order === null) {
          notices.push({
            code: "order_unavailable",
            query: name,
            message: `The query "${name}" sorts "${query.collection}" by ${query.order.by}, which it does not have; it is sorted by publication date`,
          });
          order = DEFAULT_ENTRY_ORDER;
        }
        const related = await relatedIds(
          name,
          registered.collection,
          query.related,
          current,
          tags,
          notices,
        );
        if (related === null) return empty;
        let listed: Awaited<ReturnType<EntriesService["list"]>>;
        try {
          listed = await entries.list(
            query.collection,
            {
              status: ["published"],
              locale: await options.locale(),
              termSets: await termSets(query.terms),
              filters: query.filters,
              related,
              orderBy: order.by,
              direction: order.direction,
              limit,
              offset: (number - 1) * limit,
            },
            { actor: ANONYMOUS_ACTOR },
          );
        } catch (error) {
          // A filter on a field the collection does not have, or not filterable: the
          // theme was checked without the site's collections.
          if (!(error instanceof ValidationError)) throw error;
          notices.push({
            code: "filter_unavailable",
            query: name,
            message: `The query "${name}" has a filter "${query.collection}" does not offer; it lists nothing`,
          });
          return empty;
        }
        const { items, total } = listed;
        authored(items, tags);
        const responded = await Promise.all(items.map((entry) => options.respond(entry)));
        // The summaries' own fields (`fields`): their relations come along as
        // `expand`'s do, their terms in one query.
        const relations = query.fields.filter((field) =>
          registered.collection.fields.some((f) => f.name === field && f.type === "relation"),
        );
        const value = await expandTerms(
          registered.collection,
          await expand(
            registered.collection,
            responded,
            [...new Set([...query.expand, ...relations])],
            tags,
          ),
          query.fields,
          tags,
        );
        if (!query.paginate) return { value };
        const pages = Math.max(1, Math.ceil(total / limit));
        return { value: { items: value, page: number, pages, total }, pages };
      }
      case "entry": {
        const registered = registry.collections.get(query.collection);
        tags.add(`collection:${query.collection}`);
        if (registered === undefined || !registry.isServed("collection", query.collection)) {
          return { value: null };
        }
        const { items } = await entries.list(
          query.collection,
          {
            status: ["published"],
            limit: 1,
            ...("id" in query.ref
              ? { ids: [query.ref.id] }
              : { slug: query.ref.slug, locale: await options.locale() }),
          },
          { actor: ANONYMOUS_ACTOR },
        );
        const [entry] = items;
        if (entry === undefined) return { value: null };
        // Found: its own tag is enough; the collection's only covers its absence.
        tags.delete(`collection:${query.collection}`);
        tags.add(`entry:${entry.id}`);
        authored([entry], tags);
        const [value] = await expand(
          registered.collection,
          [await options.respond(entry)],
          query.expand,
          tags,
        );
        return { value: value ?? null };
      }
      case "singleton": {
        tags.add(`singleton:${query.slug}`);
        if (registry.singletons.get(query.slug) === undefined) return { value: null };
        return { value: await options.singletons.get(query.slug, { actor: ANONYMOUS_ACTOR }) };
      }
      case "menu": {
        const menu = await options.menus.forLocation(query.location);
        if (menu === null) {
          tags.add(`menu-location:${query.location}`);
          return { value: null };
        }
        for (const tag of menu.tags) tags.add(tag);
        return { value: { id: menu.id, name: menu.name, items: menu.items } };
      }
      case "terms": {
        tags.add(`taxonomy:${query.taxonomy}`);
        if (!registry.isServed("taxonomy", query.taxonomy)) return { value: [] };
        const { items } = await options.terms.list(
          query.taxonomy,
          { limit: 1000 },
          { actor: ANONYMOUS_ACTOR },
        );
        // Each term's page in the site's locale, all of them in one query (ADR 0027, amended).
        const paths = new Map<string, string | null>();
        for (const row of await publicTermsByIds(
          session(),
          items.map((term) => term.id),
          await options.locale(),
        )) {
          paths.set(row.id, row.path);
        }
        return {
          value: items.map((term) => {
            const path = paths.get(term.id) ?? null;
            return { ...term, route: path === null ? null : { path } };
          }),
        };
      }
    }
  }

  return {
    async run(queries, { where, page, entry: current }) {
      const names = Object.keys(queries);
      if (names.length > QUERY_LIMITS.queries) {
        throw new TemplateQueryError(
          `The ${where} declares ${names.length} queries; at most ${QUERY_LIMITS.queries} are run`,
        );
      }
      // Written by hand or with `q`: parsed again, so defaults are filled in.
      const parsed = names.map((name) => {
        const result = QueryDescriptorSchema.safeParse(queries[name]);
        if (!result.success) {
          throw new TemplateQueryError(`The query "${name}" of the ${where} is not a query`);
        }
        return { name, query: result.data };
      });
      const notices: TemplateDataNotice[] = [];
      const ran = await Promise.all(
        parsed.map(async ({ name, query }) => {
          const tags = new Set<string>();
          const result = await runOne(`${where}.${name}`, query, page, current, tags, notices);
          return { name, query, result, tags };
        }),
      );
      const data: Record<string, unknown> = {};
      const tags = new Set<string>();
      const media = new Set<string>();
      let paginated: QueryRun["paginated"] = null;
      const documents: ShownDocument[] = [];
      for (const { name, query, result, tags: own } of ran) {
        data[name] = result.value;
        for (const tag of own) tags.add(tag);
        if (
          query.kind === "entries" &&
          query.paginate &&
          page !== null &&
          result.pages !== undefined
        ) {
          paginated = { query: `${where}.${name}`, pages: result.pages };
        }
        if (query.kind === "singleton" && result.value !== null) {
          const fields = registry.singletons.get(query.slug)?.singleton.fields ?? [];
          const { values } = result.value as { values: Values };
          mediaOf({ fields, values }, media);
          richTextsOf(fields, values, `singleton:${query.slug}`, documents);
        }
        if (query.kind === "entry" && result.value !== null) {
          const shown = result.value as PublicEntryShape & { id: string };
          const fields = registry.collections.get(shown.collection)?.collection.fields ?? [];
          richTextsOf(fields, shown.values, `entry:${shown.id}`, documents);
        }
        const listed =
          query.kind === "entries"
            ? query.paginate
              ? (result.value as { items: PublicEntryShape[] }).items
              : (result.value as PublicEntryShape[])
            : query.kind === "entry" && result.value !== null
              ? [result.value as PublicEntryShape]
              : [];
        for (const entry of listed) for (const id of mediaOfEntry(entry)) media.add(id);
      }
      return { data, tags: [...tags].sort(), media: [...media], paginated, notices, documents };
    },

    mediaOfEntry,

    async expandRoute(entry) {
      const tags = new Set<string>();
      const empty = { expanded: {}, expandedTerms: {}, assignedTerms: {} };
      const registered = registry.collections.get(entry.collection);
      if (registered === undefined) return { entry: { ...empty, ...entry }, tags: [] };
      const { collection } = registered;
      const relations = collection.fields
        .filter((field) => field.type === "relation")
        .map((field) => field.name);
      const [[expanded], terms] = await Promise.all([
        expand(collection, [entry], relations, tags),
        termsOfEntry(collection, entry, tags),
      ]);
      // Always the three, empty when the collection has none.
      return { entry: { ...empty, ...(expanded ?? entry), ...terms }, tags: [...tags].sort() };
    },

    async withTerms(items) {
      const tags = new Set<string>();
      const found = await assignedTermsOf(items, tags);
      return { items: found, tags: [...tags].sort() };
    },

    async neighbors(entry) {
      const none = { previous: null, next: null, tags: [] };
      const registered = registry.collections.get(entry.collection);
      if (
        registered === undefined ||
        registered.collection.supports.hierarchical ||
        entry.publishedAt === null ||
        !registry.isServed("collection", entry.collection)
      ) {
        return none;
      }
      const ids = await publishedNeighborIds(session(), {
        id: entry.id,
        collection: entry.collection,
        locale: entry.locale,
        publishedAt: entry.publishedAt,
      });
      const tags = new Set<string>([`collection:${entry.collection}`]);
      const wanted = [ids.previous, ids.next].filter((id): id is string => id !== null);
      const found = await published(entry.collection, wanted, tags);
      return {
        previous: ids.previous === null ? null : (found.get(ids.previous) ?? null),
        next: ids.next === null ? null : (found.get(ids.next) ?? null),
        tags: [...tags].sort(),
      };
    },

    async resolveMedia(ids) {
      const rows = await getMediaByIds(session(), [...ids]);
      return new Map(rows.map((row) => [row.id, options.media.publicOf(row)]));
    },
  };
}
