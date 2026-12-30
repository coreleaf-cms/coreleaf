import { type EntryStatus, foldForSearch, type ListingFilter } from "@coreleaf/schema";
import { quote } from "../collections/ddl.ts";
import type { TableSet } from "../collections/types.ts";
import { fromDatabaseValue, toDatabaseValue } from "../collections/values.ts";
import { type Executor, executorFor, type Session } from "../session.ts";
import { type FieldValues, fieldStore } from "./fields.ts";
import { fieldFilterConditions } from "./filters.ts";
import { isUuid } from "./queries.ts";
import { loadEntryTerms } from "./terms.ts";

/**
 * Entries of a collection: the `cms_entries` row plus the collection's own
 * tables (ADR 0003). Values cross this boundary as API values: decimal
 * strings, ISO dates, parsed JSON (ADR 0006).
 */

export interface EntryRecord {
  id: string;
  collection: string;
  slug: string;
  /** The slug was written by hand (ADR 0012). */
  slugManual: boolean;
  status: EntryStatus;
  author: string | null;
  locale: string;
  parent: string | null;
  position: number | null;
  /** The named template chosen for the entry (ADR 0027); `null` follows the hierarchy. */
  template: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  deletedAt: string | null;
  /** Incremented on every write (optimistic concurrency, ADR 0008). */
  version: number;
}

/** Field values by field name; groups are nested objects, multiple values are arrays. */
export type EntryValues = FieldValues;

/** Term ids by taxonomy slug, in their stored order. */
export type EntryTerms = Record<string, string[]>;

export interface StoredEntry {
  record: EntryRecord;
  values: EntryValues;
  /** Terms assigned through `supports.taxonomies` (ADR 0013). */
  terms: EntryTerms;
}

/** `title` sorts by the search label: the slug source's value, folded (case and accents ignored). */
export type EntryOrder = "createdAt" | "updatedAt" | "publishedAt" | "slug" | "position" | "title";

export interface EntryQuery {
  fieldFilters?: readonly ListingFilter[] | undefined;
  status?: readonly EntryStatus[] | undefined;
  locale?: string | undefined;
  /** Default: `exclude`. */
  trashed?: "exclude" | "only" | "include" | undefined;
  /** An entry id, or `null` for top-level entries. */
  parent?: string | null | undefined;
  /** Only entries that have this term assigned. */
  term?: string | undefined;
  /**
   * Only entries with at least one term of each set: a set is "any of these",
   * the sets together "all of them". An empty set matches nothing; ids that
   * are not UUIDs are dropped.
   */
  termSets?: readonly (readonly string[])[] | undefined;
  /** Only entries by this author. */
  author?: string | undefined;
  /** Only the entry with this slug (unique per collection and locale). */
  slug?: string | undefined;
  /** Only these entries; ids that are not UUIDs match nothing. */
  ids?: readonly string[] | undefined;
  /**
   * Only entries whose search label or slug contains `text`, both compared
   * folded by `foldForSearch` (case and accents ignored), so SQLite and
   * Postgres agree without depending on a collation. `%` and `_` match only
   * themselves. An entry whose label is not written yet is found by its slug.
   */
  search?: { text: string } | undefined;
  /**
   * Only entries a reader may see (ADR 0009): their own, published entries
   * outside the trash, other unpublished entries with `readPrivate`, and
   * others' trashed entries with `trashOfOthers`.
   */
  visibleTo?: EntryVisibility | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
  /** Default: `createdAt`, descending. Nulls always sort last. */
  orderBy?: EntryOrder | undefined;
  direction?: "asc" | "desc" | undefined;
}

export interface EntryVisibility {
  /** The reader's user id, or `null` for an anonymous reader. */
  author: string | null;
  readPrivate: boolean;
  trashOfOthers: boolean;
}

export type EntryRecordChanges = Partial<
  Omit<EntryRecord, "id" | "collection" | "createdAt" | "updatedAt" | "version">
>;

const RECORD_COLUMNS: Record<keyof EntryRecord, string> = {
  id: "id",
  collection: "collection",
  slug: "slug",
  slugManual: "slug_manual",
  status: "status",
  author: "author",
  locale: "locale",
  parent: "parent",
  position: "position",
  template: "template",
  createdAt: "created_at",
  updatedAt: "updated_at",
  publishedAt: "published_at",
  deletedAt: "deleted_at",
  version: "version",
};

const TIMESTAMPS = new Set<keyof EntryRecord>([
  "createdAt",
  "updatedAt",
  "publishedAt",
  "deletedAt",
]);

export interface EntriesRepository {
  insert(session: Session, record: EntryRecord, values: EntryValues): Promise<void>;
  /**
   * Changes the record and the values of the fields present in `values`; sets
   * `updatedAt` and increments `version`. With `expectedVersion`, nothing
   * changes unless the stored version still matches; returns whether it wrote.
   */
  update(
    session: Session,
    id: string,
    record: EntryRecordChanges,
    values: EntryValues,
    updatedAt: string,
    expectedVersion?: number,
  ): Promise<boolean>;
  /** An entry of this collection, trashed or not. */
  get(session: Session, id: string): Promise<StoredEntry | null>;
  list(session: Session, query?: EntryQuery): Promise<{ items: StoredEntry[]; total: number }>;
  /** Deletes the entry and, by cascade, its rows in every table. */
  delete(session: Session, id: string): Promise<void>;
  /**
   * What search labels are made of, in id order: every entry after `after`,
   * or (`pending`) only those without a label. `value` is the main table's
   * `field` column, `undefined` without a field.
   */
  searchLabelSources(
    session: Session,
    query: { field: string | null; after?: string | null; pending?: boolean; limit: number },
  ): Promise<{ id: string; slug: string; value: unknown }[]>;
}

/** Search labels of entries by id, written as they are given (already folded). */
export async function setSearchLabels(
  session: Session,
  labels: readonly { id: string; label: string }[],
): Promise<void> {
  const ex = executorFor(session);
  for (const { id, label } of labels) {
    await ex.run("UPDATE cms_entries SET search_label = ? WHERE id = ?", [label, id]);
  }
}

/** How many entries of the collection have no search label yet (a partial index). */
export async function pendingSearchLabels(session: Session, collection: string): Promise<number> {
  const [row] = await executorFor(session).all<{ n: number | string }>(
    "SELECT count(*) AS n FROM cms_entries WHERE collection = ? AND search_label IS NULL",
    [collection],
  );
  return Number(row?.n ?? 0);
}

/** How many entries the collection has, trashed ones included. */
export async function countEntries(session: Session, collection: string): Promise<number> {
  const [row] = await executorFor(session).all<{ n: number | string }>(
    "SELECT count(*) AS n FROM cms_entries WHERE collection = ?",
    [collection],
  );
  return Number(row?.n ?? 0);
}

/**
 * The SQL condition of the entries a reader may see (its parameters pushed to
 * `params`): published ones; with `readPrivate`, every live one; their own,
 * trashed or not; others' trash with `trashOfOthers`.
 */
function visibilityCondition(visibleTo: EntryVisibility, params: unknown[]): string {
  const { author, readPrivate, trashOfOthers } = visibleTo;
  const live = readPrivate ? "deleted_at IS NULL" : "(deleted_at IS NULL AND status = 'published')";
  const visible = [live];
  if (trashOfOthers) visible.push("deleted_at IS NOT NULL");
  if (author !== null && isUuid(author)) {
    visible.push("author = ?");
    params.push(author);
  }
  return `(${visible.join(" OR ")})`;
}

/** Across collections: which ones, and what the reader may see of them. */
export interface EntriesAcrossQuery {
  collections: readonly string[];
  /** Omitted: every entry (the system). */
  visibleTo?: EntryVisibility | undefined;
}

/** How many live entries a collection has in a status. */
export interface EntryStatusCount {
  collection: string;
  status: EntryStatus;
  count: number;
}

/** The `WHERE` of a read across collections: live entries only, never the trash. */
function acrossCondition(query: EntriesAcrossQuery, params: unknown[]): string {
  const where = ["deleted_at IS NULL"];
  where.push(
    query.collections.length === 0
      ? "1 = 0"
      : `collection IN (${query.collections.map(() => "?").join(", ")})`,
  );
  params.push(...query.collections);
  if (query.visibleTo !== undefined) where.push(visibilityCondition(query.visibleTo, params));
  return where.join(" AND ");
}

/**
 * The live entries of some collections by collection and status, as the
 * reader may see them (the admin's dashboard, R-4). One grouped query.
 */
export async function countEntriesByStatus(
  session: Session,
  query: EntriesAcrossQuery,
): Promise<EntryStatusCount[]> {
  const params: unknown[] = [];
  const rows = await executorFor(session).all<{
    collection: string;
    status: string;
    n: number | string;
  }>(
    `SELECT collection, status, count(*) AS n FROM cms_entries WHERE ${acrossCondition(query, params)} GROUP BY collection, status ORDER BY collection, status`,
    params,
  );
  return rows.map((row) => ({
    collection: row.collection,
    status: row.status as EntryStatus,
    count: Number(row.n),
  }));
}

/**
 * The live entries edited last across some collections, newest first, as the
 * reader may see them: their ids and collections, at most `limit` (1 to 50).
 */
export async function recentEntryIds(
  session: Session,
  query: EntriesAcrossQuery & { limit: number },
): Promise<{ id: string; collection: string }[]> {
  const params: unknown[] = [];
  const limit = Math.max(1, Math.min(Math.trunc(query.limit), 50));
  const rows = await executorFor(session).all<{ id: string; collection: string }>(
    `SELECT id, collection FROM cms_entries WHERE ${acrossCondition(query, params)} ORDER BY updated_at DESC, id DESC LIMIT ${limit}`,
    params,
  );
  return rows.map((row) => ({ id: String(row.id), collection: row.collection }));
}

/**
 * The published entries of a collection and locale just before and just
 * after one, in the listings' order (`published_at`, then `id`): ids only,
 * `null` at either end (ADR 0027, amended). Two queries of one row each, on
 * `cms_entries_neighbors_idx`.
 */
/**
 * The statement of `publishedNeighborIds`, for one side: a range of
 * `cms_entries_neighbors_idx` read in its order, the row value comparing the
 * date then the id. Internal: its tests read its plan.
 */
export function neighborStatement(before: boolean): string {
  const [op, direction] = before ? ["<", "DESC"] : [">", "ASC"];
  return `SELECT id FROM cms_entries WHERE collection = ? AND status = 'published' AND locale = ? AND deleted_at IS NULL AND published_at IS NOT NULL AND (published_at, id) ${op} (?, ?) ORDER BY published_at ${direction}, id ${direction} LIMIT 1`;
}

export async function publishedNeighborIds(
  session: Session,
  entry: { id: string; collection: string; locale: string; publishedAt: string },
): Promise<{ previous: string | null; next: string | null }> {
  const ex = executorFor(session);
  const at = toDatabaseValue(ex.dialect, { kind: "timestamp" }, entry.publishedAt);
  const one = async (before: boolean): Promise<string | null> => {
    const [row] = await ex.all<{ id: unknown }>(neighborStatement(before), [
      entry.collection,
      entry.locale,
      at,
      entry.id,
    ]);
    return row === undefined ? null : String(row.id);
  };
  const [previous, next] = await Promise.all([one(true), one(false)]);
  return { previous, next };
}

/** Where the search labels of a collection stand (see `cms_collections.search_source`). */
export interface SearchLabelState {
  source: string | null;
  progress: { source: string; after: string | null } | null;
}

export async function searchLabelState(
  session: Session,
  collection: string,
): Promise<SearchLabelState> {
  const [row] = await executorFor(session).all<{
    search_source: string | null;
    search_progress: string | null;
  }>("SELECT search_source, search_progress FROM cms_collections WHERE slug = ?", [collection]);
  const progress =
    row?.search_progress == null ? null : (JSON.parse(row.search_progress) as unknown);
  const valid =
    typeof progress === "object" &&
    progress !== null &&
    typeof (progress as { source?: unknown }).source === "string";
  return {
    source: row?.search_source ?? null,
    progress: valid ? (progress as SearchLabelState["progress"]) : null,
  };
}

export async function setSearchLabelState(
  session: Session,
  collection: string,
  state: SearchLabelState,
): Promise<void> {
  await executorFor(session).run(
    "UPDATE cms_collections SET search_source = ?, search_progress = ? WHERE slug = ?",
    [state.source, state.progress === null ? null : JSON.stringify(state.progress), collection],
  );
}

/** `LIKE` text that matches itself: `\\`, `%` and `_` escaped with `\\`. */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, "\\$&");

/** The repository of one collection, built from its table description. */
export function entriesRepository(set: TableSet): EntriesRepository {
  if (set.kind !== "collection") throw new Error("Entries belong to collections");
  const fields = fieldStore(set);

  return {
    async insert(session, record, values) {
      const ex = executorFor(session);
      const columns = Object.values(RECORD_COLUMNS);
      await ex.run(
        `INSERT INTO cms_entries (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        (Object.keys(RECORD_COLUMNS) as (keyof EntryRecord)[]).map((key) =>
          recordValue(ex, key, record[key]),
        ),
      );
      const main = fields.mainInsert(ex, values);
      await ex.run(
        `INSERT INTO ${quote(fields.main.name)} (${["entry_id", ...main.columns].join(", ")}) VALUES (${["?", ...main.marks].join(", ")})`,
        [record.id, ...main.params],
      );
      await fields.insertRows(ex, record.id, values);
    },

    async update(session, id, record, values, updatedAt, expectedVersion) {
      const ex = executorFor(session);
      const changes = Object.entries(record) as [keyof EntryRecord, unknown][];
      const sets = [
        ...changes.map(([key]) => `${RECORD_COLUMNS[key]} = ?`),
        "updated_at = ?",
        "version = version + 1",
      ];
      const guard = expectedVersion === undefined ? "" : " AND version = ?";
      const changed = await ex.run(
        `UPDATE cms_entries SET ${sets.join(", ")} WHERE id = ?${guard}`,
        [
          ...changes.map(([key, value]) => recordValue(ex, key, value)),
          recordValue(ex, "updatedAt", updatedAt),
          id,
          ...(expectedVersion === undefined ? [] : [expectedVersion]),
        ],
      );
      if (changed === 0) return false;
      await fields.update(ex, id, values);
      return true;
    },

    async get(session, id) {
      if (!isUuid(id)) return null;
      const ex = executorFor(session);
      const rows = await ex.all<EntryRow>(
        "SELECT * FROM cms_entries WHERE id = ? AND collection = ?",
        [id, set.slug],
      );
      const [row] = rows;
      if (row === undefined) return null;
      const [entry] = await withValues(ex, [toRecord(ex, row)]);
      return entry ?? null;
    },

    async list(session, query = {}) {
      const ex = executorFor(session);
      const where = ["collection = ?"];
      const params: unknown[] = [set.slug];
      const trashed = query.trashed ?? "exclude";
      if (trashed === "exclude") where.push("deleted_at IS NULL");
      if (trashed === "only") where.push("deleted_at IS NOT NULL");
      if (query.status !== undefined && query.status.length > 0) {
        where.push(`status IN (${query.status.map(() => "?").join(", ")})`);
        params.push(...query.status);
      }
      if (query.locale !== undefined) {
        where.push("locale = ?");
        params.push(query.locale);
      }
      if (query.parent !== undefined) {
        where.push(query.parent === null ? "parent IS NULL" : "parent = ?");
        if (query.parent !== null) params.push(query.parent);
      }
      if (query.term !== undefined) {
        where.push("id IN (SELECT entry_id FROM cms_entry_terms WHERE term_id = ?)");
        params.push(isUuid(query.term) ? query.term : null);
      }
      if (query.slug !== undefined) {
        where.push("slug = ?");
        params.push(query.slug);
      }
      for (const set of query.termSets ?? []) {
        const ids = set.filter(isUuid);
        where.push(
          ids.length === 0
            ? "1 = 0"
            : `id IN (SELECT entry_id FROM cms_entry_terms WHERE term_id IN (${ids.map(() => "?").join(", ")}))`,
        );
        params.push(...ids);
      }
      if (query.ids !== undefined) {
        const ids = query.ids.filter(isUuid);
        where.push(ids.length === 0 ? "1 = 0" : `id IN (${ids.map(() => "?").join(", ")})`);
        params.push(...ids);
      }
      if (query.author !== undefined) {
        where.push("author = ?");
        params.push(isUuid(query.author) ? query.author : null);
      }
      const text = query.search === undefined ? "" : foldForSearch(query.search.text);
      if (text !== "") {
        const pattern = `%${escapeLike(text)}%`;
        where.push("(search_label LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\')");
        params.push(pattern, pattern);
      }
      if (query.visibleTo !== undefined) where.push(visibilityCondition(query.visibleTo, params));
      const filtered = fieldFilterConditions(set, query.fieldFilters ?? [], ex.dialect);
      where.push(...filtered.where);
      params.push(...filtered.params);
      const condition = where.join(" AND ");
      const order = query.orderBy ?? "createdAt";
      const column = order === "title" ? "search_label" : RECORD_COLUMNS[order];
      const direction = query.direction === "asc" ? "ASC" : "DESC";
      // Entries never moved have no position: they follow by creation, as
      // moving them numbers them (`siblingEntryIds`), so both agree.
      const tieBreak =
        order === "position" ? `created_at ${direction}, id ${direction}` : `id ${direction}`;
      const limit = Math.max(0, Math.min(query.limit ?? 50, 500));
      const offset = Math.max(0, query.offset ?? 0);
      const rows = await ex.all<EntryRow>(
        `SELECT * FROM cms_entries WHERE ${condition} ORDER BY CASE WHEN ${column} IS NULL THEN 1 ELSE 0 END, ${column} ${direction}, ${tieBreak} LIMIT ${limit} OFFSET ${offset}`,
        params,
      );
      const [count] = await ex.all<{ n: number | string }>(
        `SELECT count(*) AS n FROM cms_entries WHERE ${condition}`,
        params,
      );
      return {
        items: await withValues(
          ex,
          rows.map((r) => toRecord(ex, r)),
        ),
        total: Number(count?.n ?? 0),
      };
    },

    async delete(session, id) {
      const ex = executorFor(session);
      await ex.run("DELETE FROM cms_slug_history WHERE subject_type = 'entry' AND subject_id = ?", [
        id,
      ]);
      await ex.run("DELETE FROM cms_entries WHERE id = ? AND collection = ?", [id, set.slug]);
    },

    async searchLabelSources(session, { field, after = null, pending = false, limit }) {
      const ex = executorFor(session);
      const column =
        field === null
          ? undefined
          : fields.main.columns.find((c) => c.field.length === 1 && c.field[0] === field);
      const where = ["e.collection = ?"];
      const params: unknown[] = [set.slug];
      if (after !== null) {
        where.push("e.id > ?");
        params.push(after);
      }
      if (pending) where.push("e.search_label IS NULL");
      const value = column === undefined ? "NULL" : `m.${quote(column.name)}`;
      const rows = await ex.all<{ id: string; slug: string; value: unknown }>(
        `SELECT e.id AS id, e.slug AS slug, ${value} AS value FROM cms_entries e LEFT JOIN ${quote(fields.main.name)} m ON m.entry_id = e.id WHERE ${where.join(" AND ")} ORDER BY e.id LIMIT ${Math.max(1, Math.trunc(limit))}`,
        params,
      );
      return rows.map((row) => ({
        id: String(row.id),
        slug: row.slug,
        value: column === undefined || row.value === null ? undefined : row.value,
      }));
    },
  };

  /** Loads the values and terms of several entries. */
  async function withValues(ex: Executor, records: EntryRecord[]): Promise<StoredEntry[]> {
    const ids = records.map((r) => r.id);
    const values = await fields.load(ex, ids);
    const terms = await loadEntryTerms(ex, ids);
    return records.map((record) => ({
      record,
      values: values.get(record.id) ?? {},
      terms: terms.get(record.id) ?? {},
    }));
  }
}

function recordValue(ex: Executor, key: keyof EntryRecord, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (TIMESTAMPS.has(key)) return toDatabaseValue(ex.dialect, { kind: "timestamp" }, value);
  if (key === "slugManual") return toDatabaseValue(ex.dialect, { kind: "boolean" }, value);
  return value;
}

/** A `cms_entries` row. */
export interface EntryRow {
  id: string;
  collection: string;
  slug: string;
  slug_manual: unknown;
  status: string;
  author: string | null;
  locale: string;
  parent: string | null;
  position: unknown;
  template: string | null;
  created_at: unknown;
  updated_at: unknown;
  published_at: unknown;
  deleted_at: unknown;
  version: unknown;
}

export function toRecord(ex: Executor, row: EntryRow): EntryRecord {
  const time = (value: unknown) =>
    value === null || value === undefined
      ? null
      : (fromDatabaseValue(ex.dialect, { kind: "timestamp" }, value) as string);
  return {
    id: String(row.id),
    collection: String(row.collection),
    slug: String(row.slug),
    slugManual: fromDatabaseValue(ex.dialect, { kind: "boolean" }, row.slug_manual) === true,
    status: row.status as EntryStatus,
    author: row.author === null ? null : String(row.author),
    locale: String(row.locale),
    parent: row.parent === null ? null : String(row.parent),
    position: row.position === null ? null : Number(row.position),
    template: row.template === null || row.template === undefined ? null : String(row.template),
    createdAt: time(row.created_at) as string,
    updatedAt: time(row.updated_at) as string,
    publishedAt: time(row.published_at),
    deletedAt: time(row.deleted_at),
    version: Number(row.version),
  };
}
