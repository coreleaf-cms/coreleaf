import type { TemplateTarget } from "@coreleaf/render";
import {
  CollectionSlugSchema,
  FieldNameSchema,
  type FilterParams,
  FilterParamsSchema,
  MenuLocationNameSchema,
} from "@coreleaf/schema";
import type { EntryResponse, PublicMenu, SingletonResponse, TermResponse } from "@coreleaf/sdk";
import { z } from "zod";
import { DefinitionError } from "./define.ts";

/**
 * Template data (ADR 0027, phase 3 task 3b): a closed vocabulary of queries a
 * template or the layout declares. A query is a description, never a call:
 * the core runs it with the visitor's access before the render starts.
 */

/** The limits of a template's queries; the core checks them when it activates a theme. */
export const QUERY_LIMITS = {
  /** Entries of one `entries` query. */
  limit: 100,
  /** Queries of one template, and of the layout. */
  queries: 10,
  /** Queries with `paginate`, between the template and the layout. */
  paginated: 1,
} as const;

/** Entries of an `entries` query without `limit`. */
export const DEFAULT_QUERY_LIMIT = 10;

/**
 * The orders an `entries` query offers: a closed list, so a listing never
 * sorts on a column without an index. `position` needs a hierarchical
 * collection, `title` a collection with a slug source.
 */
export const ENTRY_ORDERS = ["publishedAt", "title", "position"] as const;

export const EntryOrderSchema = z.strictObject({
  by: z.enum(ENTRY_ORDERS),
  direction: z.enum(["asc", "desc"]),
});
export type EntryOrder = z.infer<typeof EntryOrderSchema>;

/** Newest first: the order of the site's listings. */
export const DEFAULT_ENTRY_ORDER: EntryOrder = { by: "publishedAt", direction: "desc" };

/** Relation fields of the entry's first level whose entries come along; they are not expanded in turn. */
const ExpandSchema = z
  .array(FieldNameSchema)
  .refine((names) => new Set(names).size === names.length, { message: "Listed twice" })
  .default([]);

const EntryRefSchema = z.union([
  z.strictObject({ id: z.string().min(1) }),
  z.strictObject({ slug: z.string().min(1) }),
]);

/** Relation filters of one `entries` query, at most. */
export const RELATED_LIMIT = 4;

/** Fields an `entries` query's summaries carry, at most. */
export const SUMMARY_FIELDS_LIMIT = 10;

/**
 * An entry the relation field points to: `"page"`, the entry the page shows
 * (none on a listing: the query is then empty), or one by id or slug.
 */
const RelatedSchema = z.strictObject({
  field: FieldNameSchema,
  to: z.union([z.literal("page"), EntryRefSchema]),
});
export type Related = z.infer<typeof RelatedSchema>;

const EntriesQuerySchema = z.strictObject({
  kind: z.literal("entries"),
  filters: FilterParamsSchema.optional(),
  collection: CollectionSlugSchema,
  /** Past `QUERY_LIMITS.limit`, refused at activation and cut at runtime. */
  limit: z.int().positive().default(DEFAULT_QUERY_LIMIT),
  order: EntryOrderSchema.default(DEFAULT_ENTRY_ORDER),
  /** Per taxonomy, term slugs: an entry with any of them; every taxonomy listed must match. */
  terms: z.record(CollectionSlugSchema, z.array(z.string().min(1)).min(1)).default({}),
  /** The page comes from `?page`; past the last one, the page is a 404. */
  paginate: z.boolean().default(false),
  expand: ExpandSchema,
  /** Entries whose relation field holds the entry named: every one listed must match. */
  related: z.array(RelatedSchema).max(RELATED_LIMIT).default([]),
  /**
   * Fields each entry's summary carries in a Liquid theme (`fields.<name>`),
   * resolved as a page's: a relation's entries and a term field's terms come
   * along. Rich text is never one: it is `nil`.
   */
  fields: z
    .array(FieldNameSchema)
    .max(SUMMARY_FIELDS_LIMIT)
    .refine((names) => new Set(names).size === names.length, { message: "Listed twice" })
    .default([]),
});

const EntryQuerySchema = z.strictObject({
  kind: z.literal("entry"),
  collection: CollectionSlugSchema,
  ref: EntryRefSchema,
  expand: ExpandSchema,
});

const SingletonQuerySchema = z.strictObject({
  kind: z.literal("singleton"),
  slug: CollectionSlugSchema,
});

const MenuQuerySchema = z.strictObject({
  kind: z.literal("menu"),
  location: MenuLocationNameSchema,
});

const TermsQuerySchema = z.strictObject({
  kind: z.literal("terms"),
  taxonomy: CollectionSlugSchema,
});

export const QueryDescriptorSchema = z.discriminatedUnion("kind", [
  EntriesQuerySchema,
  EntryQuerySchema,
  SingletonQuerySchema,
  MenuQuerySchema,
  TermsQuerySchema,
]);
export type QueryDescriptor = z.infer<typeof QueryDescriptorSchema>;
export type QueryKind = QueryDescriptor["kind"];

declare const RESULT: unique symbol;

/** A query and, for the types only, what it gives the template. */
export type Query<T> = QueryDescriptor & { readonly [RESULT]?: T };

/** An entry with the entries of its expanded relation fields, beside its `values`. */
export type ExpandedEntry<F extends string> = [F] extends [never]
  ? EntryResponse
  : EntryResponse & {
      readonly expanded: {
        /** One entry, the entries of a multiple relation, or `null` when it points to nothing public. */
        readonly [K in F]: EntryResponse | readonly EntryResponse[] | null;
      };
    };

/** A page of entries: what a paginated `entries` query gives. */
export interface EntryPage<T> {
  readonly items: readonly T[];
  /** From 1. */
  readonly page: number;
  readonly pages: number;
  readonly total: number;
}

export interface EntriesOptions<F extends string, P extends boolean> {
  readonly filters?: FilterParams;
  readonly limit?: number;
  readonly order?: EntryOrder;
  readonly terms?: Readonly<Record<string, readonly string[]>>;
  readonly paginate?: P;
  readonly expand?: readonly F[];
  readonly related?: readonly Related[];
  readonly fields?: readonly string[];
}

function describe<T>(input: unknown): Query<T> {
  const result = QueryDescriptorSchema.safeParse(input);
  if (!result.success) throw new DefinitionError("query", result.error);
  return result.data;
}

/** The vocabulary: nothing else reaches a template. */
export const q = {
  /** Published entries of a collection, newest first unless `order` says otherwise. */
  entries<const F extends string = never, const P extends boolean = false>(
    collection: string,
    options: EntriesOptions<F, P> = {},
  ): Query<P extends true ? EntryPage<ExpandedEntry<F>> : readonly ExpandedEntry<F>[]> {
    return describe({ kind: "entries", collection, ...options });
  },
  /** A published entry by id or slug; `null` when there is none. */
  entry<const F extends string = never>(
    collection: string,
    ref: { readonly id: string } | { readonly slug: string },
    options: { readonly expand?: readonly F[] } = {},
  ): Query<ExpandedEntry<F> | null> {
    return describe({ kind: "entry", collection, ref, ...options });
  },
  /** A singleton's values in the site's locale; `null` when it is not defined. */
  singleton(slug: string): Query<SingletonResponse | null> {
    return describe({ kind: "singleton", slug });
  },
  /** The menu of a location of the theme; `null` when none is assigned. */
  menu(location: string): Query<PublicMenu | null> {
    return describe({ kind: "menu", location });
  },
  /** The terms of a taxonomy. */
  terms(taxonomy: string): Query<readonly TermResponse[]> {
    return describe({ kind: "terms", taxonomy });
  },
};

/** What a query function receives: the route, never the request. */
export interface QueryContext {
  /** Normalized filters of the route listing; empty outside a collection listing. */
  readonly filters?: FilterParams;
  readonly path: string;
  readonly target: TemplateTarget;
  /** The route's entry: an entry, a page, or the front page showing a page. */
  readonly entry?: EntryResponse | undefined;
  /** A term's page. */
  readonly term?: TermResponse | undefined;
  /** From 1; `1` outside listings. */
  readonly page: number;
}

export type Queries = Readonly<Record<string, Query<unknown>>>;

/** An object of queries, or a pure function of the route that returns one. */
export type QueriesInput<Q extends Queries> = Q | ((context: QueryContext) => Q);

export type QueryResults<Q extends Queries> = {
  readonly [K in keyof Q]: Q[K] extends Query<infer T> ? T : never;
};

export type QueryLimitIssue =
  | { code: "too_many_queries"; in: "template" | "layout"; count: number }
  | { code: "limit_too_big"; in: "template" | "layout"; query: string; limit: number }
  | { code: "too_many_paginated"; queries: string[] };

/**
 * The structural limits of one page's queries: the template's and the
 * layout's. Each issue refuses the theme when it is activated.
 */
export function queryLimitIssues(template: Queries, layout: Queries = {}): QueryLimitIssue[] {
  const issues: QueryLimitIssue[] = [];
  const paginated: string[] = [];
  for (const [where, queries] of [
    ["template", template],
    ["layout", layout],
  ] as const) {
    const names = Object.keys(queries);
    if (names.length > QUERY_LIMITS.queries) {
      issues.push({ code: "too_many_queries", in: where, count: names.length });
    }
    for (const name of names) {
      const query = queries[name];
      if (query?.kind !== "entries") continue;
      if (query.limit > QUERY_LIMITS.limit) {
        issues.push({ code: "limit_too_big", in: where, query: name, limit: query.limit });
      }
      if (query.paginate) paginated.push(`${where}.${name}`);
    }
  }
  if (paginated.length > QUERY_LIMITS.paginated) {
    issues.push({ code: "too_many_paginated", queries: paginated });
  }
  return issues;
}

/** The queries of a template or layout for a route: the object, or what its function returns. */
export function queriesFor(input: QueriesInput<Queries>, context: QueryContext): Queries {
  return typeof input === "function" ? input(context) : input;
}

/** An issue of the structural limits, as a sentence. */
export function describeQueryLimitIssue(issue: QueryLimitIssue): string {
  switch (issue.code) {
    case "too_many_queries":
      return `the ${issue.in} declares ${issue.count} queries; at most ${QUERY_LIMITS.queries}`;
    case "limit_too_big":
      return `the query "${issue.query}" of the ${issue.in} lists ${issue.limit} entries; at most ${QUERY_LIMITS.limit}`;
    case "too_many_paginated":
      return `${issue.queries.join(" and ")} are both paginated; a page has at most one paginated query`;
  }
}
