import type { EntryStatus } from "@coreleaf/schema";
import { type DefinitionSource, definitionSourceOf } from "../collections/apply.ts";
import { fromDatabaseValue, toDatabaseValue } from "../collections/values.ts";
import { type Executor, executorFor, type Session } from "../session.ts";
import { uuidv7 } from "../uuid.ts";

/** Queries on entries that do not depend on a collection's own tables. */

/**
 * Slugs in use by non-trashed entries of `(collection, locale)` that are
 * `base` or `base-<n>`, for picking the next free suffix (ADR 0012).
 */
export async function slugsLike(
  session: Session,
  collection: string,
  locale: string,
  base: string,
  exceptId?: string,
): Promise<string[]> {
  const ex = executorFor(session);
  const except = exceptId !== undefined && isUuid(exceptId);
  const rows = await ex.all<{ slug: string }>(
    `SELECT slug FROM cms_entries WHERE collection = ? AND locale = ? AND deleted_at IS NULL AND (slug = ? OR slug LIKE ?)${except ? " AND id <> ?" : ""}`,
    [collection, locale, base, `${base}-%`, ...(except ? [exceptId] : [])],
  );
  return rows.map((r) => r.slug);
}

/**
 * Whether an error is a violation of the unique slug of `(collection, locale)`.
 * Two concurrent writers on Postgres can both find a slug free; the second
 * insert fails with this error.
 */
export function isSlugConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("cms_entries_slug_uq") ||
    message.includes(
      "UNIQUE constraint failed: cms_entries.collection, cms_entries.locale, cms_entries.slug",
    )
  );
}

/** What a slug belongs to: an entry or a term (ADR 0013). */
export interface SlugSubject {
  type: "entry" | "term";
  id: string;
}

/**
 * Records the previous slug of an entry that had been published, or of a term
 * (ADR 0012, ADR 0013). `locale` is `null` for terms.
 */
export async function recordSlugChange(
  session: Session,
  subject: SlugSubject,
  slug: string,
  locale: string | null,
  changedAt: string,
  /** The public path before the change, when the entry had one (ADR 0016). */
  path: string | null = null,
): Promise<void> {
  const ex = executorFor(session);
  await ex.run(
    "INSERT INTO cms_slug_history (id, subject_type, subject_id, slug, locale, path, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [uuidv7(), subject.type, subject.id, slug, locale, path, time(ex, changedAt)],
  );
}

/** Deletes the slug history of a subject; the table has no foreign key to cascade from. */
export async function deleteSlugHistory(session: Session, subject: SlugSubject): Promise<void> {
  await executorFor(session).run(
    "DELETE FROM cms_slug_history WHERE subject_type = ? AND subject_id = ?",
    [subject.type, subject.id],
  );
}

export interface SlugChange {
  slug: string;
  locale: string | null;
  /** The public path at the time, if the entry had one. */
  path: string | null;
  changedAt: string;
}

/** Earlier slugs of an entry or a term, oldest first. */
export async function slugHistory(session: Session, subject: SlugSubject): Promise<SlugChange[]> {
  const ex = executorFor(session);
  const rows = await ex.all<{
    slug: string;
    locale: string | null;
    path: string | null;
    changed_at: unknown;
  }>(
    "SELECT slug, locale, path, changed_at FROM cms_slug_history WHERE subject_type = ? AND subject_id = ? ORDER BY changed_at, id",
    [subject.type, subject.id],
  );
  return rows.map((r) => ({
    slug: r.slug,
    locale: r.locale,
    path: r.path,
    changedAt: readTime(ex, r.changed_at),
  }));
}

/** The collection and parent of an entry, or `null` if it does not exist. */
export async function entryParent(
  session: Session,
  id: string,
): Promise<{ collection: string; parent: string | null; deleted: boolean } | null> {
  if (!isUuid(id)) return null;
  const rows = await executorFor(session).all<{
    collection: string;
    parent: string | null;
    deleted_at: unknown;
  }>("SELECT collection, parent, deleted_at FROM cms_entries WHERE id = ?", [id]);
  const [row] = rows;
  if (row === undefined) return null;
  return { collection: row.collection, parent: row.parent, deleted: row.deleted_at !== null };
}

export type ReferenceTarget =
  | { kind: "entry"; collection: string }
  | { kind: "media" }
  | { kind: "term"; taxonomy: string };

/** The ids of `ids` that do not exist as the given target. */
export async function missingReferences(
  session: Session,
  target: ReferenceTarget,
  ids: readonly string[],
): Promise<string[]> {
  // Ids are UUIDs; anything else cannot exist (and Postgres refuses it outright).
  const unique = [...new Set(ids)];
  const valid = unique.filter(isUuid);
  if (valid.length === 0) return unique;
  const marks = valid.map(() => "?").join(", ");
  const [text, scope] =
    target.kind === "entry"
      ? [
          `SELECT id FROM cms_entries WHERE collection = ? AND id IN (${marks})`,
          [target.collection],
        ]
      : target.kind === "term"
        ? [`SELECT id FROM cms_terms WHERE taxonomy = ? AND id IN (${marks})`, [target.taxonomy]]
        : [`SELECT id FROM cms_media WHERE id IN (${marks})`, []];
  const rows = await executorFor(session).all<{ id: string }>(text, [...scope, ...valid]);
  const found = new Set(rows.map((r) => String(r.id)));
  return unique.filter((id) => !found.has(id));
}

/** Whether a string is a UUID. Every id of the CMS is a UUIDv7 (ADR 0006). */
export const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// --- Revisions -------------------------------------------------------------

export interface Revision {
  id: string;
  entryId: string;
  status: EntryStatus;
  /** Full snapshot of the entry: its record and its values (ADR 0003). */
  data: unknown;
  author: string | null;
  createdAt: string;
}

export async function insertRevision(
  session: Session,
  revision: Omit<Revision, "id">,
): Promise<string> {
  const ex = executorFor(session);
  const id = uuidv7();
  const json = ex.dialect === "postgres" ? "CAST(? AS text)::jsonb" : "?";
  await ex.run(
    `INSERT INTO cms_revisions (id, entry_id, status, data, author, created_at) VALUES (?, ?, ?, ${json}, ?, ?)`,
    [
      id,
      revision.entryId,
      revision.status,
      JSON.stringify(revision.data),
      revision.author,
      time(ex, revision.createdAt),
    ],
  );
  return id;
}

/** Revisions of an entry, newest first. */
export async function listRevisions(session: Session, entryId: string): Promise<Revision[]> {
  const ex = executorFor(session);
  const rows = await ex.all<RevisionRow>(
    "SELECT * FROM cms_revisions WHERE entry_id = ? ORDER BY created_at DESC, id DESC",
    [entryId],
  );
  return rows.map((row) => toRevision(ex, row));
}

export async function getRevision(session: Session, id: string): Promise<Revision | null> {
  const ex = executorFor(session);
  if (!isUuid(id)) return null;
  const [row] = await ex.all<RevisionRow>("SELECT * FROM cms_revisions WHERE id = ?", [id]);
  return row === undefined ? null : toRevision(ex, row);
}

interface RevisionRow {
  id: string;
  entry_id: string;
  status: string;
  data: unknown;
  author: string | null;
  created_at: unknown;
}

function toRevision(ex: Executor, row: RevisionRow): Revision {
  return {
    id: String(row.id),
    entryId: String(row.entry_id),
    status: row.status as EntryStatus,
    data: fromDatabaseValue(ex.dialect, { kind: "json" }, row.data),
    author: row.author === null ? null : String(row.author),
    createdAt: readTime(ex, row.created_at),
  };
}

// --- Settings ----------------------------------------------------------------

/** A setting's value, or `undefined` when it is not set. */
export async function readSetting(session: Session, key: string): Promise<unknown> {
  const ex = executorFor(session);
  const [row] = await ex.all<{ value: unknown }>("SELECT value FROM cms_settings WHERE key = ?", [
    key,
  ]);
  return row === undefined ? undefined : fromDatabaseValue(ex.dialect, { kind: "json" }, row.value);
}

export async function deleteSetting(session: Session, key: string): Promise<void> {
  await executorFor(session).run("DELETE FROM cms_settings WHERE key = ?", [key]);
}

/** Every stored setting, by key; internal keys included. */
export async function listSettings(session: Session): Promise<{ key: string; value: unknown }[]> {
  const ex = executorFor(session);
  const rows = await ex.all<{ key: string; value: unknown }>(
    "SELECT key, value FROM cms_settings ORDER BY key",
    [],
  );
  return rows.map((row) => ({
    key: row.key,
    value: fromDatabaseValue(ex.dialect, { kind: "json" }, row.value),
  }));
}

export async function writeSetting(session: Session, key: string, value: unknown): Promise<void> {
  const ex = executorFor(session);
  const json = ex.dialect === "postgres" ? "CAST(? AS text)::jsonb" : "?";
  await ex.run(
    `INSERT INTO cms_settings (key, value, updated_at) VALUES (?, ${json}, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, JSON.stringify(value), time(ex, new Date().toISOString())],
  );
}

// --- Definitions --------------------------------------------------------------

export interface DefinitionRow {
  slug: string;
  definition: unknown;
  hash: string;
  source: DefinitionSource;
  /** The plugin that declares it, when `source` is `plugin` (ADR 0044). */
  owner: string | null;
}

export type DefinitionKind = "collection" | "singleton" | "taxonomy";

const DEFINITION_TABLES: Record<DefinitionKind, string> = {
  collection: "cms_collections",
  singleton: "cms_singletons",
  taxonomy: "cms_taxonomies",
};

/** Every stored definition of a kind, by slug. */
export async function listDefinitions(
  session: Session,
  kind: DefinitionKind,
): Promise<DefinitionRow[]> {
  const ex = executorFor(session);
  const rows = await ex.all<{
    slug: string;
    definition: unknown;
    hash: string;
    source: string;
    owner: string | null;
  }>(`SELECT slug, definition, hash, source, owner FROM ${DEFINITION_TABLES[kind]} ORDER BY slug`);
  return rows.map((row) => ({
    slug: row.slug,
    definition: fromDatabaseValue(ex.dialect, { kind: "json" }, row.definition),
    hash: row.hash,
    source: definitionSourceOf(row.source),
    owner: row.owner ?? null,
  }));
}

/**
 * Stores a taxonomy definition. Taxonomies have no tables of their own, so
 * they skip the collection migration engine (ADR 0013).
 */
export async function writeTaxonomyDefinition(
  session: Session,
  slug: string,
  definition: unknown,
  hash: string,
  source: DefinitionSource,
  owner: string | null = null,
): Promise<void> {
  const ex = executorFor(session);
  const json = ex.dialect === "postgres" ? "CAST(? AS text)::jsonb" : "?";
  const stamp = time(ex, new Date().toISOString());
  await ex.run(
    `INSERT INTO cms_taxonomies (slug, definition, hash, source, owner, created_at, updated_at) VALUES (?, ${json}, ?, ?, ?, ?, ?) ON CONFLICT (slug) DO UPDATE SET definition = excluded.definition, hash = excluded.hash, source = excluded.source, owner = excluded.owner, updated_at = excluded.updated_at`,
    [
      slug,
      JSON.stringify(definition),
      hash,
      source,
      source === "plugin" ? owner : null,
      stamp,
      stamp,
    ],
  );
}

/**
 * Gives stored definitions of the `code` origin to the plugin that now
 * declares them (ADR 0045): the source and owner change, the definition,
 * its tables and its entries do not. Definitions of another origin are left
 * as they are. Returns what changed, by kind.
 */
export async function adoptDefinitions(
  session: Session,
  owner: string,
  slugs: Readonly<Record<DefinitionKind, readonly string[]>>,
): Promise<{ kind: DefinitionKind; slug: string }[]> {
  const ex = executorFor(session);
  const adopted: { kind: DefinitionKind; slug: string }[] = [];
  for (const kind of ["taxonomy", "singleton", "collection"] as const) {
    for (const slug of slugs[kind]) {
      const [row] = await ex.all<{ source: string }>(
        `SELECT source FROM ${DEFINITION_TABLES[kind]} WHERE slug = ?`,
        [slug],
      );
      if (row?.source !== "code") continue;
      await ex.run(
        `UPDATE ${DEFINITION_TABLES[kind]} SET source = 'plugin', owner = ?, updated_at = ? WHERE slug = ? AND source = 'code'`,
        [owner, time(ex, new Date().toISOString()), slug],
      );
      adopted.push({ kind, slug });
    }
  }
  return adopted;
}

export async function deleteTaxonomyDefinition(session: Session, slug: string): Promise<void> {
  await executorFor(session).run("DELETE FROM cms_taxonomies WHERE slug = ?", [slug]);
}

function time(ex: Executor, iso: string): unknown {
  return toDatabaseValue(ex.dialect, { kind: "timestamp" }, iso);
}

function readTime(ex: Executor, value: unknown): string {
  return fromDatabaseValue(ex.dialect, { kind: "timestamp" }, value) as string;
}

/** How many entries of a collection chose a named template. */
export interface EntryTemplateCount {
  collection: string;
  template: string;
  count: number;
}

/**
 * Entries that chose a named template, counted by collection and template in
 * one grouped query, without loading them (ADR 0027). Trashed entries are not
 * counted. Ordered by collection, then template.
 */
export async function countEntryTemplates(session: Session): Promise<EntryTemplateCount[]> {
  const rows = await executorFor(session).all<{
    collection: string;
    template: string;
    count: unknown;
  }>(
    "SELECT collection, template, COUNT(*) AS count FROM cms_entries WHERE template IS NOT NULL AND deleted_at IS NULL GROUP BY collection, template ORDER BY collection, template",
    [],
  );
  return rows.map((row) => ({
    collection: String(row.collection),
    template: String(row.template),
    count: Number(row.count),
  }));
}
