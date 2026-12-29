import { ENTRY_STATUSES, MENU_ITEM_KINDS, ROLES } from "@coreleaf/schema";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  timestamp as pgTimestamp,
  primaryKey,
  snakeCase,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { uuidv7 } from "../../uuid.ts";

/**
 * Core tables for Postgres (ADR 0006, ADR 0007). Keep in sync with
 * `../sqlite/schema.ts`: the parity test compares both.
 */

const table = snakeCase.table;
const id = () =>
  uuid()
    .primaryKey()
    .$defaultFn(() => uuidv7());
const ref = () => uuid();
const timestamp = () => pgTimestamp({ withTimezone: true, mode: "date" });
const createdAt = () =>
  timestamp()
    .notNull()
    .$defaultFn(() => new Date());
const updatedAt = () =>
  timestamp()
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date());
const json = () => jsonb();
const bool = () => boolean();
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

// --- Auth (Better Auth, renamed with `modelName`) --------------------------

export const users = table(
  "cms_users",
  {
    id: id(),
    name: text().notNull(),
    email: text().notNull().unique(),
    emailVerified: bool().notNull().default(false),
    image: text(),
    role: text().notNull().default("contributor"),
    /** Set when an admin sets the password: the user changes it at the next sign-in. */
    mustChangePassword: bool().notNull().default(false),
    /** The last successful sign-in, set by the server, never by Better Auth (ADR 0052). */
    lastSignInAt: timestamp(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("cms_users_role_check", sql`${t.role} in (${oneOf(ROLES)})`)],
);

export const sessions = table(
  "cms_sessions",
  {
    id: id(),
    userId: ref()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    expiresAt: timestamp().notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("cms_sessions_user_idx").on(t.userId)],
);

export const accounts = table(
  "cms_accounts",
  {
    id: id(),
    userId: ref()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp(),
    refreshTokenExpiresAt: timestamp(),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("cms_accounts_user_idx").on(t.userId)],
);

export const verifications = table(
  "cms_verifications",
  {
    id: id(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("cms_verifications_identifier_idx").on(t.identifier)],
);

// --- Definitions (code-defined and runtime-created) ------------------------

const definitionColumns = () => ({
  slug: text().primaryKey(),
  definition: json().notNull(),
  /** Hash of the canonical JSON of `definition`. */
  hash: text().notNull(),
  source: text().notNull(),
  /**
   * The package name of the plugin that declares it, when `source` is
   * `plugin` (ADR 0044). No foreign key: it outlives the plugin's record,
   * so an uninstalled plugin's definitions stay detached with their owner.
   */
  owner: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
const sourceCheck = (name: string, column: AnyPgColumn) =>
  check(name, sql`${column} in ('code', 'runtime', 'plugin')`);
/** A plugin's definition, and only a plugin's, names its owner. */
const ownerCheck = (name: string, source: AnyPgColumn, owner: AnyPgColumn) =>
  check(name, sql`(${source} = 'plugin') = (${owner} is not null)`);

export const collections = table(
  "cms_collections",
  {
    ...definitionColumns(),
    /**
     * What the search labels of its entries were folded from, once every
     * label is done: `<fold version>:<field>`, or `<fold version>:` for the
     * slug alone. `null` until the first run.
     */
    searchSource: text(),
    /** A run in progress, to resume where it stopped: `{ source, after }` as JSON. */
    searchProgress: text(),
  },
  (t) => [
    sourceCheck("cms_collections_source_check", t.source),
    ownerCheck("cms_collections_owner_check", t.source, t.owner),
  ],
);
export const singletons = table("cms_singletons", definitionColumns(), (t) => [
  sourceCheck("cms_singletons_source_check", t.source),
  ownerCheck("cms_singletons_owner_check", t.source, t.owner),
]);
export const taxonomies = table("cms_taxonomies", definitionColumns(), (t) => [
  sourceCheck("cms_taxonomies_source_check", t.source),
  ownerCheck("cms_taxonomies_owner_check", t.source, t.owner),
]);

// --- Content ---------------------------------------------------------------

export const entries = table(
  "cms_entries",
  {
    id: id(),
    collection: text()
      .notNull()
      .references(() => collections.slug, { onDelete: "restrict" }),
    slug: text().notNull(),
    /** The slug was written by hand, so it no longer follows its source field (ADR 0012). */
    slugManual: bool().notNull().default(false),
    status: text().notNull(),
    author: ref().references(() => users.id, { onDelete: "set null" }),
    locale: text().notNull(),
    parent: ref().references((): AnyPgColumn => entries.id, { onDelete: "set null" }),
    position: integer(),
    /**
     * The named template chosen for the entry, offered by a theme for its
     * collection (ADR 0027); `null` follows the template hierarchy.
     */
    template: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    publishedAt: timestamp(),
    deletedAt: timestamp(),
    /** Incremented on every write; optimistic concurrency (ADR 0008). */
    version: integer().notNull().default(1),
    /**
     * The entry's label (its `slugSource` value, else its slug) folded by
     * `foldForSearch`, for `q`. Internal: never part of the API. `null` until
     * the entries service or the label run writes it.
     */
    searchLabel: text(),
  },
  (t) => [
    check("cms_entries_status_check", sql`${t.status} in (${oneOf(ENTRY_STATUSES)})`),
    uniqueIndex("cms_entries_slug_uq")
      .on(t.collection, t.locale, t.slug)
      .where(sql`${t.deletedAt} is null`),
    index("cms_entries_collection_status_idx").on(t.collection, t.status),
    // The orders of public listings and template queries (ADR 0027): never a sort without an index.
    index("cms_entries_published_idx").on(t.collection, t.status, t.publishedAt),
    // An entry's previous and next (ADR 0027, amended): read in order, never sorted.
    index("cms_entries_neighbors_idx")
      .on(t.collection, t.status, t.locale, t.publishedAt, t.id)
      .where(sql`${t.deletedAt} is null`),
    index("cms_entries_title_idx").on(t.collection, t.status, t.searchLabel),
    index("cms_entries_position_idx").on(t.collection, t.status, t.position),
    index("cms_entries_parent_idx").on(t.parent),
    index("cms_entries_author_idx").on(t.author),
    index("cms_entries_search_pending_idx").on(t.collection).where(sql`${t.searchLabel} is null`),
  ],
);

/**
 * Earlier slugs of entries that had been published and of terms, for 301
 * redirects (ADR 0012, ADR 0013). No foreign key: the subject is an entry or a
 * term, so the services delete the history together with its subject.
 */
export const slugHistory = table(
  "cms_slug_history",
  {
    id: id(),
    subjectType: text().notNull(),
    subjectId: ref().notNull(),
    slug: text().notNull(),
    /** The entry's locale; `null` for terms, which have no locale in phase 1. */
    locale: text(),
    /** The entry's public path before the change, for 301 redirects (ADR 0016). */
    path: text(),
    changedAt: createdAt(),
  },
  (t) => [
    check("cms_slug_history_subject_type_check", sql`${t.subjectType} in ('entry', 'term')`),
    index("cms_slug_history_subject_idx").on(t.subjectType, t.subjectId),
    index("cms_slug_history_slug_idx").on(t.subjectType, t.slug),
  ],
);

/**
 * Every public path of the site (ADR 0016, ADR 0027): published entries,
 * collection archives and terms. The unique `(locale, path)` index is the
 * conflict detection between all of them. A check per kind keeps each row
 * pointing at exactly one thing; pagination never adds rows.
 */
export const routes = table(
  "cms_routes",
  {
    id: id(),
    locale: text().notNull(),
    path: text().notNull(),
    /** `entry`, `archive` or `term`. */
    kind: text().notNull(),
    entryId: ref().references(() => entries.id, { onDelete: "cascade" }),
    termId: ref().references(() => terms.id, { onDelete: "cascade" }),
    /** The collection of an archive; `null` for entries and terms. */
    collection: text(),
  },
  (t) => [
    uniqueIndex("cms_routes_path_uq").on(t.locale, t.path),
    uniqueIndex("cms_routes_entry_uq").on(t.entryId),
    uniqueIndex("cms_routes_term_uq").on(t.termId, t.locale),
    uniqueIndex("cms_routes_archive_uq").on(t.collection, t.locale),
    check(
      "cms_routes_kind_check",
      sql`(${t.kind} = 'entry' and ${t.entryId} is not null and ${t.termId} is null and ${t.collection} is null) or (${t.kind} = 'term' and ${t.termId} is not null and ${t.entryId} is null and ${t.collection} is null) or (${t.kind} = 'archive' and ${t.collection} is not null and ${t.entryId} is null and ${t.termId} is null)`,
    ),
  ],
);

export const revisions = table(
  "cms_revisions",
  {
    id: id(),
    entryId: ref()
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    status: text().notNull(),
    /** Full snapshot of the entry, child rows of `group` fields included. */
    data: json().notNull(),
    author: ref().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    check("cms_revisions_status_check", sql`${t.status} in (${oneOf(ENTRY_STATUSES)})`),
    index("cms_revisions_entry_idx").on(t.entryId, t.createdAt),
  ],
);

export const terms = table(
  "cms_terms",
  {
    id: id(),
    taxonomy: text()
      .notNull()
      .references(() => taxonomies.slug, { onDelete: "restrict" }),
    slug: text().notNull(),
    name: text().notNull(),
    description: text(),
    parent: ref().references((): AnyPgColumn => terms.id, { onDelete: "set null" }),
    position: integer(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("cms_terms_slug_uq").on(t.taxonomy, t.slug),
    index("cms_terms_parent_idx").on(t.parent),
  ],
);

export const entryTerms = table(
  "cms_entry_terms",
  {
    entryId: ref()
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    termId: ref()
      .notNull()
      .references(() => terms.id, { onDelete: "cascade" }),
    position: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.entryId, t.termId] }),
    index("cms_entry_terms_term_idx").on(t.termId),
  ],
);

// --- Menus (ADR 0031) -------------------------------------------------------

export const menus = table("cms_menus", {
  id: id(),
  name: text().notNull(),
  /** The language of the menu: the site's, moved with its content (ADR 0012). */
  locale: text().notNull(),
  /** Incremented on every save; optimistic concurrency (ADR 0008). */
  version: integer().notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const menuItems = table(
  "cms_menu_items",
  {
    id: id(),
    menuId: ref()
      .notNull()
      .references(() => menus.id, { onDelete: "cascade" }),
    /** One level of nesting: the children of a deleted item move up. */
    parentId: ref().references((): AnyPgColumn => menuItems.id, { onDelete: "set null" }),
    /** The item's place in the whole menu, children included. */
    position: integer().notNull(),
    /** `entry`, `term`, `archive` or `url`. */
    kind: text().notNull(),
    /** Empty: the title or name of what the item points to. */
    label: text().notNull().default(""),
    entryId: ref().references(() => entries.id, { onDelete: "cascade" }),
    termId: ref().references(() => terms.id, { onDelete: "cascade" }),
    /** The collection of an archive; text, so changing a collection keeps the item. */
    collection: text(),
    url: text(),
  },
  (t) => [
    index("cms_menu_items_menu_idx").on(t.menuId, t.position),
    index("cms_menu_items_parent_idx").on(t.parentId),
    index("cms_menu_items_entry_idx").on(t.entryId),
    index("cms_menu_items_term_idx").on(t.termId),
    check("cms_menu_items_kind_check", sql`${t.kind} in (${oneOf(MENU_ITEM_KINDS)})`),
    check(
      "cms_menu_items_target_check",
      sql`(${t.kind} = 'entry' and ${t.entryId} is not null and ${t.termId} is null and ${t.collection} is null and ${t.url} is null) or (${t.kind} = 'term' and ${t.termId} is not null and ${t.entryId} is null and ${t.collection} is null and ${t.url} is null) or (${t.kind} = 'archive' and ${t.collection} is not null and ${t.entryId} is null and ${t.termId} is null and ${t.url} is null) or (${t.kind} = 'url' and ${t.url} is not null and ${t.entryId} is null and ${t.termId} is null and ${t.collection} is null)`,
    ),
  ],
);

/** Which menu fills each location a theme declares; kept by name across themes. */
export const menuLocations = table("cms_menu_locations", {
  location: text().primaryKey(),
  menuId: ref()
    .notNull()
    .references(() => menus.id, { onDelete: "cascade" }),
});

export const media = table(
  "cms_media",
  {
    id: id(),
    storageKey: text().notNull().unique(),
    filename: text().notNull(),
    mime: text().notNull(),
    size: bigint({ mode: "number" }).notNull(),
    width: integer(),
    height: integer(),
    alt: text(),
    /** SHA-256 of the file, hex; for integrity checks and duplicates. */
    checksum: text(),
    /** The storage that holds the file: `local` or `s3:<id>` (ADR 0023). */
    storage: text().notNull().default("local"),
    /**
     * Image variants of fixed widths (ADR 0023): `[{ width, height, key }]`.
     * `null` while not generated (no `sharp`, or media from before them);
     * `[]` when there is none to make.
     */
    variants: json(),
    /** `filename` folded with `foldForSearch`, for `q`; filled at boot for older rows. */
    filenameSearch: text(),
    createdBy: ref().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("cms_media_created_by_idx").on(t.createdBy),
    index("cms_media_checksum_idx").on(t.checksum),
  ],
);

/**
 * Files of deleted or reprocessed media that could not be removed from their
 * storage (ADR 0023). `cms media process` retries them.
 */
export const mediaOrphans = table(
  "cms_media_orphans",
  {
    storage: text().notNull(),
    storageKey: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.storage, t.storageKey] })],
);

/**
 * The media used inside rich text (ADR 0022): by an entry, or by a singleton
 * in one locale. `restrict`: a media item in use cannot be deleted.
 */
export const contentMedia = table(
  "cms_content_media",
  {
    id: id(),
    mediaId: ref()
      .notNull()
      .references(() => media.id, { onDelete: "restrict" }),
    entryId: ref().references(() => entries.id, { onDelete: "cascade" }),
    singleton: text().references(() => singletons.slug, { onDelete: "cascade" }),
    locale: text(),
    /** The column of the `richText` field in the definition's main table. */
    columnName: text().notNull(),
  },
  (t) => [
    check("cms_content_media_owner_check", sql`(${t.entryId} is null) <> (${t.singleton} is null)`),
    index("cms_content_media_media_idx").on(t.mediaId),
    index("cms_content_media_entry_idx").on(t.entryId),
    index("cms_content_media_singleton_idx").on(t.singleton, t.locale),
  ],
);

// --- Settings and migrations -----------------------------------------------

export const settings = table("cms_settings", {
  key: text().primaryKey(),
  value: json().notNull(),
  updatedAt: updatedAt(),
});

/**
 * The log of a content pack's load (ADR 0063): one row per step, written
 * before the step, so a load cut short can be undone. Internal: never exported
 * with the configuration.
 */
export const contentLoad = table(
  "cms_content_load",
  {
    id: id(),
    /** The step's place in the load. */
    seq: integer().notNull(),
    /** `media`, `file`, `term`, `entry`, `menu`, `singleton`, `setting` or `menu_location`. */
    kind: text().notNull(),
    /** The element's natural key, unique within its kind. */
    key: text().notNull(),
    /** The element's id, once the service answered. */
    elementId: text(),
    /** The load clashed with someone else's element, which it never removes. */
    clash: bool().notNull().default(false),
    /** A singleton's, setting's or location's value before the load, and the value it wrote. */
    before: json(),
    written: json(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("cms_content_load_key_uq").on(t.kind, t.key)],
);

export const schemaMigrations = table(
  "cms_schema_migrations",
  {
    id: id(),
    targetKind: text().notNull(),
    targetSlug: text().notNull(),
    fromHash: text(),
    /** Null when the collection or singleton was removed. */
    toHash: text(),
    plan: json().notNull(),
    snapshot: text(),
    appliedBy: ref().references(() => users.id, { onDelete: "set null" }),
    appliedAt: createdAt(),
  },
  (t) => [
    check("cms_schema_migrations_kind_check", sql`${t.targetKind} in ('collection', 'singleton')`),
    index("cms_schema_migrations_target_idx").on(t.targetKind, t.targetSlug),
  ],
);

// --- Plugins (ADR 0033, ADR 0035) -------------------------------------------

/** A plugin that was installed once: it keeps its row, and its segment, for good. */
export const plugins = table(
  "cms_plugins",
  {
    /** The package name. */
    name: text().primaryKey(),
    /** `cms_p_<segment>_<table>`: assigned at install, never recomputed (ADR 0035). */
    segment: text().notNull().unique(),
    /** The namespace of its blocks' types, unique per site and fixed for the package (ADR 0036). */
    namespace: text().unique(),
    version: text().notNull(),
    /** `inactive`, `active` or `uninstalled`. */
    status: text().notNull().default("inactive"),
    /** The permissions the site's admin approved (ADR 0034); null before the first approval. */
    approvedPermissions: json(),
    /** The table declaration applied to the database. */
    tables: json().notNull(),
    installedAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("cms_plugins_status_check", sql`${t.status} in ('inactive', 'active', 'uninstalled')`),
  ],
);

/** The history of the tables of each plugin: migrations, restores and removals. */
export const pluginMigrations = table(
  "cms_plugin_migrations",
  {
    id: id(),
    plugin: text()
      .notNull()
      .references(() => plugins.name, { onDelete: "cascade" }),
    /** `migrate`, `restore` or `drop`. */
    kind: text().notNull(),
    fromVersion: text(),
    toVersion: text().notNull(),
    planHash: text().notNull(),
    plan: json().notNull(),
    /** The declaration before: what a restore of the snapshot brings back. */
    previousTables: json().notNull(),
    /** Where the copy of the plugin's tables taken before the change is; null when none. */
    snapshot: json(),
    appliedBy: ref().references(() => users.id, { onDelete: "set null" }),
    appliedAt: createdAt(),
  },
  (t) => [
    check("cms_plugin_migrations_kind_check", sql`${t.kind} in ('migrate', 'restore', 'drop')`),
    index("cms_plugin_migrations_plugin_idx").on(t.plugin, t.appliedAt),
  ],
);

/**
 * Scheduled jobs of plugins (ADR 0041): one-off and recurring, taken with a
 * lease so several processes share the queue, retried with backoff, and
 * `dead` after their last attempt, until an admin retries them.
 */
export const jobs = table(
  "cms_jobs",
  {
    id: id(),
    plugin: text()
      .notNull()
      .references(() => plugins.name, { onDelete: "cascade" }),
    /** The job's name in `definePlugin({ jobs })`. */
    name: text().notNull(),
    /** Optional: one job per plugin, name and key (a recurring job's is `recurring`). */
    key: text(),
    payload: json().notNull(),
    /** `pending` (waiting, or taken while its lease holds) or `dead`. */
    status: text().notNull().default("pending"),
    runAt: timestamp().notNull(),
    attempts: integer().notNull().default(0),
    maxAttempts: integer().notNull(),
    /** Its last failure, plain and trimmed. */
    lastError: text(),
    /** Milliseconds between runs of a recurring job; null for a one-off job. */
    everyMs: integer(),
    leaseOwner: text(),
    leaseExpiresAt: timestamp(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("cms_jobs_status_check", sql`${t.status} in ('pending', 'dead')`),
    uniqueIndex("cms_jobs_key_unique").on(t.plugin, t.name, t.key),
    index("cms_jobs_due_idx").on(t.status, t.runAt),
  ],
);

/**
 * Plugins' redirect rules (ADR 0038): an exact path or a prefix to a
 * destination, with 301 or 302. Applied after the routes and the slug
 * history, only while their plugin runs; one owner per source and match.
 */
export const redirects = table(
  "cms_redirects",
  {
    id: id(),
    plugin: text()
      .notNull()
      .references(() => plugins.name, { onDelete: "cascade" }),
    /** A path of the site, without a trailing slash, a query or a fragment. */
    source: text().notNull(),
    /** `exact`, or `prefix`: the path and the paths under it. */
    match: text().notNull(),
    /** A path of the site or an http(s) URL. */
    destination: text().notNull(),
    status: integer().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("cms_redirects_match_check", sql`${t.match} in ('exact', 'prefix')`),
    check("cms_redirects_status_check", sql`${t.status} in (301, 302)`),
    uniqueIndex("cms_redirects_source_unique").on(t.source, t.match),
    index("cms_redirects_plugin_idx").on(t.plugin),
  ],
);
