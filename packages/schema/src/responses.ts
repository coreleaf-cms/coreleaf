// What the content API answers, and what a plugin's `content` and `media`
// give and take (phase 4 task 3, ADR 0021, ADR 0034): one contract for the
// REST API, the SDK, the core and plugins. The SDK re-exports these.
import { z } from "zod";
import { ENTRY_STATUSES, EntryStatusSchema } from "./entry.ts";
import { PublicMediaVariantSchema } from "./public-media.ts";

/** An author as the API shows it: never the email (ADR 0009). */
export const AuthorSchema = z.strictObject({ id: z.string(), name: z.string() }).nullable();

export type Author = z.infer<typeof AuthorSchema>;

/** Field values keyed by field name; typed per collection by `collectionToEntrySchema()`. */
export const ValuesSchema = z.record(z.string(), z.unknown());

/**
 * An entry's public path, relative to the site's URL (`GET /api/site`):
 * served now (`live: true`), or the one it will have once published.
 */
export const EntryRouteSchema = z.strictObject({
  path: z.string().startsWith("/"),
  live: z.boolean(),
});

export type EntryRoute = z.infer<typeof EntryRouteSchema>;

/**
 * An entry in a response. `version` is what an update sends as
 * `expectedVersion`; `values` is typed per collection by
 * `collectionToEntrySchema()`.
 */
export const EntryResponseSchema = z.strictObject({
  id: z.string(),
  collection: z.string(),
  slug: z.string(),
  slugManual: z.boolean(),
  status: EntryStatusSchema,
  author: AuthorSchema,
  locale: z.string(),
  parent: z.string().nullable(),
  position: z.number().int().nullable(),
  /** The named template chosen for the entry; `null` follows the template hierarchy. */
  template: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  publishedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
  version: z.number().int().positive(),
  values: ValuesSchema,
  terms: z.record(z.string(), z.array(z.string())),
  incomplete: z.boolean(),
  /** `null` when the collection has no routes (`routing: false`). */
  route: EntryRouteSchema.nullable(),
});

export type EntryResponse = z.infer<typeof EntryResponseSchema>;

/** A media item in a response. */
export const MediaResponseSchema = z.strictObject({
  id: z.string(),
  /** Public URL of the file. */
  url: z.string(),
  storageKey: z.string(),
  filename: z.string(),
  mime: z.string(),
  size: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  alt: z.string().nullable(),
  checksum: z.string().nullable(),
  /** The storage that holds the file: `local` or `s3:<id>` (ADR 0023). */
  storage: z.string(),
  /** Image variants of fixed widths, narrowest first (ADR 0023); empty when there are none yet. */
  variants: z.array(PublicMediaVariantSchema),
  createdBy: AuthorSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type MediaResponse = z.infer<typeof MediaResponseSchema>;

/** The most items one list gives a plugin. */
export const MAX_PLUGIN_LIST_SIZE = 100;

/**
 * What a plugin may ask of `content.list` (ADR 0034): the paging and simple
 * filters of the REST API, typed instead of strings.
 */
export const EntryListInputSchema = z.strictObject({
  status: z.array(z.enum(ENTRY_STATUSES)).max(ENTRY_STATUSES.length).optional(),
  slug: z.string().max(512).optional(),
  ids: z.array(z.uuid()).max(MAX_PLUGIN_LIST_SIZE).optional(),
  locale: z.string().max(35).optional(),
  /** Text in the slug or the `slugSource` field, ignoring case and accents. */
  q: z.string().max(200).optional(),
  limit: z.int().min(1).max(MAX_PLUGIN_LIST_SIZE).default(20),
  offset: z.int().min(0).default(0),
});

export type EntryListInput = z.input<typeof EntryListInputSchema>;

/** What a plugin may ask of `media.list`: the REST API's filters, typed. */
export const MediaListInputSchema = z.strictObject({
  /** Exact types (`image/png`) or families (`image/`). */
  mime: z.string().min(1).max(255).optional(),
  createdBy: z.string().max(64).optional(),
  /** Part of the file name, ignoring case and accents. */
  q: z.string().max(200).optional(),
  limit: z.int().min(1).max(MAX_PLUGIN_LIST_SIZE).default(20),
  offset: z.int().min(0).default(0),
});

export type MediaListInput = z.input<typeof MediaListInputSchema>;

/** One page of a plugin's list: the items and the total. */
export interface ListResult<T> {
  readonly items: T[];
  readonly total: number;
}
