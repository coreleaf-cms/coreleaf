import { foldForSearch, type MediaVariant, MediaVariantSchema } from "@coreleaf/schema";
import { z } from "zod";
import type { TableSet } from "./collections/types.ts";
import { fromDatabaseValue, toDatabaseValue } from "./collections/values.ts";
import { isUuid } from "./entries/queries.ts";
import { escapeLike } from "./entries/repository.ts";
import { type Executor, executorFor, type Session } from "./session.ts";

/** A row of `cms_media` (ADR 0015). The file itself lives in the storage driver. */
export interface MediaRecord {
  id: string;
  storageKey: string;
  filename: string;
  mime: string;
  size: number;
  /** `null` in phase 1; filled when images are processed (R3). */
  width: number | null;
  height: number | null;
  alt: string | null;
  /** SHA-256 of the file, hex. */
  checksum: string | null;
  /** The storage that holds the file: `local` or `s3:<id>` (ADR 0023). */
  storage: string;
  /**
   * Image variants of fixed widths, narrowest first (ADR 0023); `null` while
   * not generated, `[]` when there is none to make.
   */
  variants: MediaVariant[] | null;
  /**
   * The version of the encoding recipe that made `variants` (ADR 0023,
   * amended): `null` for rows written before it was recorded.
   */
  variantsRecipe: number | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MediaQuery {
  /**
   * Exact types (`image/png`) or families (`image/`), separated by commas:
   * a file of any of them matches.
   */
  mime?: string | undefined;
  createdBy?: string | undefined;
  /** Part of the file name, ignoring case and accents (`foldForSearch`). */
  search?: string | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

/** Where a media item is used: entries (with their trash state) and singletons. */
export interface MediaReferences {
  entries: { id: string; collection: string; trashed: boolean }[];
  singletons: string[];
}

interface MediaRow {
  id: unknown;
  storage_key: string;
  filename: string;
  mime: string;
  size: unknown;
  width: unknown;
  height: unknown;
  alt: string | null;
  checksum: string | null;
  storage: string;
  variants: unknown;
  created_by: unknown;
  created_at: unknown;
  updated_at: unknown;
}

const time = (ex: Executor, iso: string) => toDatabaseValue(ex.dialect, { kind: "timestamp" }, iso);
const readTime = (ex: Executor, value: unknown) =>
  fromDatabaseValue(ex.dialect, { kind: "timestamp" }, value) as string;
const readInt = (value: unknown) => (value === null || value === undefined ? null : Number(value));

/**
 * The column holds `{ recipe, items }` since the recipe is recorded; older
 * rows hold the bare list of variants, read with no recipe.
 */
const VariantsSchema = z.union([
  z.array(MediaVariantSchema).transform((items) => ({ recipe: null, items })),
  z.strictObject({ recipe: z.int().positive(), items: z.array(MediaVariantSchema) }),
]);

/** JSON text on SQLite, a value on Postgres; anything unreadable is "not generated". */
function readVariants(value: unknown): { recipe: number | null; items: MediaVariant[] | null } {
  const none = { recipe: null, items: null };
  if (value === null || value === undefined) return none;
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return none;
    }
  }
  const result = VariantsSchema.safeParse(parsed);
  if (!result.success) return none;
  return {
    recipe: result.data.recipe,
    items: [...result.data.items].sort((a, b) => a.width - b.width),
  };
}

/** JSON parameters are cast from text on Postgres: a jsonb parameter would be encoded again. */
const jsonParam = (ex: Executor) => (ex.dialect === "postgres" ? "CAST(? AS text)::jsonb" : "?");
const variantsValue = (variants: MediaVariant[] | null, recipe: number | null) =>
  variants === null
    ? null
    : JSON.stringify(recipe === null ? variants : { recipe, items: variants });

function variantsOf(value: unknown): Pick<MediaRecord, "variants" | "variantsRecipe"> {
  const { recipe, items } = readVariants(value);
  return { variants: items, variantsRecipe: items === null ? null : recipe };
}

function toMedia(ex: Executor, row: MediaRow): MediaRecord {
  return {
    id: String(row.id),
    storageKey: row.storage_key,
    filename: row.filename,
    mime: row.mime,
    size: Number(row.size),
    width: readInt(row.width),
    height: readInt(row.height),
    alt: row.alt,
    checksum: row.checksum,
    storage: row.storage,
    ...variantsOf(row.variants),
    createdBy: row.created_by === null ? null : String(row.created_by),
    createdAt: readTime(ex, row.created_at),
    updatedAt: readTime(ex, row.updated_at),
  };
}

export async function insertMedia(session: Session, media: MediaRecord): Promise<void> {
  const ex = executorFor(session);
  await ex.run(
    `INSERT INTO cms_media (id, storage_key, filename, filename_search, mime, size, width, height, alt, checksum, storage, variants, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${jsonParam(ex)}, ?, ?, ?)`,
    [
      media.id,
      media.storageKey,
      media.filename,
      foldForSearch(media.filename),
      media.mime,
      media.size,
      media.width,
      media.height,
      media.alt,
      media.checksum,
      media.storage,
      variantsValue(media.variants, media.variantsRecipe),
      media.createdBy,
      time(ex, media.createdAt),
      time(ex, media.updatedAt),
    ],
  );
}

export async function getMedia(session: Session, id: string): Promise<MediaRecord | null> {
  if (!isUuid(id)) return null;
  const ex = executorFor(session);
  const [row] = await ex.all<MediaRow>("SELECT * FROM cms_media WHERE id = ?", [id]);
  return row === undefined ? null : toMedia(ex, row);
}

/** Media rows by id, in one query; ids without a row, or that are not UUIDs, are left out. */
export async function getMediaByIds(
  session: Session,
  ids: readonly string[],
): Promise<MediaRecord[]> {
  const wanted = [...new Set(ids.filter(isUuid))];
  if (wanted.length === 0) return [];
  const ex = executorFor(session);
  const rows = await ex.all<MediaRow>(
    `SELECT * FROM cms_media WHERE id IN (${wanted.map(() => "?").join(", ")})`,
    wanted,
  );
  return rows.map((row) => toMedia(ex, row));
}

/** The media item stored under a key, for serving its file. */
export async function getMediaByStorageKey(
  session: Session,
  storageKey: string,
): Promise<MediaRecord | null> {
  const ex = executorFor(session);
  const [row] = await ex.all<MediaRow>("SELECT * FROM cms_media WHERE storage_key = ?", [
    storageKey,
  ]);
  return row === undefined ? null : toMedia(ex, row);
}

/** `2026/12/<id>-photo-w640.webp` → `2026/12/<id>-photo`; `null` for a key of another shape. */
function variantBase(key: string): string | null {
  const match = /^(.+)-w[1-9][0-9]{0,4}(?:\.[a-z0-9]+)?$/.exec(key);
  return match?.[1] ?? null;
}

/**
 * The media row that records `key` among its variants (ADR 0023): looked up
 * from the record, never by assuming the variant has the original's
 * extension. `null` when no row records it.
 */
export async function getMediaByVariantKey(
  session: Session,
  key: string,
): Promise<MediaRecord | null> {
  const base = variantBase(key);
  if (base === null) return null;
  const ex = executorFor(session);
  const pattern = `${base.replace(/[\\%_]/g, (c) => `\\${c}`)}.%`;
  const rows = await ex.all<MediaRow>(
    "SELECT * FROM cms_media WHERE storage_key = ? OR storage_key LIKE ? ESCAPE '\\'",
    [base, pattern],
  );
  for (const row of rows) {
    const media = toMedia(ex, row);
    if (media.variants?.some((variant) => variant.key === key) === true) return media;
  }
  return null;
}

/** Newest first. */
export async function listMedia(
  session: Session,
  query: MediaQuery = {},
): Promise<{ items: MediaRecord[]; total: number }> {
  const ex = executorFor(session);
  const conditions: string[] = [];
  const params: unknown[] = [];
  const types = (query.mime ?? "")
    .split(",")
    .map((type) => type.trim())
    .filter((type) => type !== "");
  if (types.length > 0) {
    const either: string[] = [];
    for (const type of types) {
      if (type.endsWith("/")) {
        // A prefix match without LIKE, so `_` and `%` mean themselves.
        either.push("substr(mime, 1, ?) = ?");
        params.push(type.length, type);
      } else {
        either.push("mime = ?");
        params.push(type);
      }
    }
    conditions.push(`(${either.join(" OR ")})`);
  }
  if (query.createdBy !== undefined) {
    if (!isUuid(query.createdBy)) return { items: [], total: 0 };
    conditions.push("created_by = ?");
    params.push(query.createdBy);
  }
  const text = query.search === undefined ? "" : foldForSearch(query.search);
  if (text !== "") {
    conditions.push("filename_search LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(text)}%`);
  }
  const where = conditions.length === 0 ? "" : ` WHERE ${conditions.join(" AND ")}`;
  const limit = Math.max(0, Math.min(query.limit ?? 50, 500));
  const offset = Math.max(0, query.offset ?? 0);
  const rows = await ex.all<MediaRow>(
    `SELECT * FROM cms_media${where} ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const [count] = await ex.all<{ n: unknown }>(
    `SELECT count(*) AS n FROM cms_media${where}`,
    params,
  );
  return { items: rows.map((r) => toMedia(ex, r)), total: Number(count?.n ?? 0) };
}

/**
 * Fills `filename_search` of rows from before the column, in batches.
 * Returns how many rows were filled.
 */
export async function fillMediaSearchNames(session: Session, batch = 500): Promise<number> {
  const ex = executorFor(session);
  let filled = 0;
  for (;;) {
    const rows = await ex.all<{ id: unknown; filename: string }>(
      `SELECT id, filename FROM cms_media WHERE filename_search IS NULL ORDER BY id LIMIT ${Math.max(1, batch)}`,
    );
    for (const row of rows) {
      await ex.run("UPDATE cms_media SET filename_search = ? WHERE id = ?", [
        foldForSearch(row.filename),
        String(row.id),
      ]);
    }
    filled += rows.length;
    if (rows.length < batch) return filled;
  }
}

/** How many media items are held by each storage other than `current`. */
export async function countMediaInOtherStorages(
  session: Session,
  current: string,
): Promise<{ storage: string; count: number }[]> {
  const rows = await executorFor(session).all<{ storage: string; n: unknown }>(
    "SELECT storage, count(*) AS n FROM cms_media WHERE storage <> ? GROUP BY storage ORDER BY storage",
    [current],
  );
  return rows.map((row) => ({ storage: row.storage, count: Number(row.n) }));
}

export async function updateMediaAlt(
  session: Session,
  id: string,
  alt: string | null,
  updatedAt: string,
): Promise<boolean> {
  if (!isUuid(id)) return false;
  const ex = executorFor(session);
  const changed = await ex.run("UPDATE cms_media SET alt = ?, updated_at = ? WHERE id = ?", [
    alt,
    time(ex, updatedAt),
    id,
  ]);
  return changed > 0;
}

/**
 * Images of one storage that need processing, in id order, after `after`:
 * never processed (`width` is null), without their variants yet (`variants`
 * is null), or with variants of another recipe than `recipe` (ADR 0023,
 * amended; rows of the older shape have none).
 */
export async function listUnprocessedMedia(
  session: Session,
  query: {
    storage: string;
    mimes: readonly string[];
    recipe: number;
    after?: string | null;
    limit?: number;
  },
): Promise<MediaRecord[]> {
  if (query.mimes.length === 0) return [];
  const ex = executorFor(session);
  // A bare list (the older shape) has no recipe: the path reads as NULL.
  const recipe =
    ex.dialect === "postgres"
      ? "(variants->>'recipe') IS DISTINCT FROM ?"
      : "json_extract(variants, '$.recipe') IS NOT ?";
  const params: unknown[] = [
    ex.dialect === "postgres" ? String(query.recipe) : query.recipe,
    query.storage,
    ...query.mimes,
  ];
  let where = `(width IS NULL OR variants IS NULL OR ${recipe}) AND storage = ? AND mime IN (${query.mimes.map(() => "?").join(", ")})`;
  if (query.after !== undefined && query.after !== null) {
    where += " AND id > ?";
    params.push(query.after);
  }
  const limit = Math.max(1, Math.min(query.limit ?? 100, 500));
  const rows = await ex.all<MediaRow>(
    `SELECT * FROM cms_media WHERE ${where} ORDER BY id LIMIT ${limit}`,
    params,
  );
  return rows.map((row) => toMedia(ex, row));
}

/** The file of a media item after processing it. */
export interface MediaFileUpdate {
  storageKey: string;
  size: number;
  checksum: string;
  width: number | null;
  height: number | null;
  variants: MediaVariant[] | null;
  /** The recipe that made `variants`; `null` writes them in the older shape. */
  variantsRecipe: number | null;
  updatedAt: string;
}

/**
 * Points the row to its processed file. Only while the row still has
 * `expectedKey`: `false` when it changed or is gone.
 */
export async function updateMediaFile(
  session: Session,
  id: string,
  expectedKey: string,
  update: MediaFileUpdate,
): Promise<boolean> {
  if (!isUuid(id)) return false;
  const ex = executorFor(session);
  const changed = await ex.run(
    `UPDATE cms_media SET storage_key = ?, size = ?, checksum = ?, width = ?, height = ?, variants = ${jsonParam(ex)}, updated_at = ? WHERE id = ? AND storage_key = ?`,
    [
      update.storageKey,
      update.size,
      update.checksum,
      update.width,
      update.height,
      variantsValue(update.variants, update.variantsRecipe),
      time(ex, update.updatedAt),
      id,
      expectedKey,
    ],
  );
  return changed > 0;
}

/** Records a file that could not be removed from its storage, to retry later. */
export async function insertMediaOrphan(
  session: Session,
  orphan: { storage: string; storageKey: string; createdAt: string },
): Promise<void> {
  const ex = executorFor(session);
  await ex.run(
    "INSERT INTO cms_media_orphans (storage, storage_key, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
    [orphan.storage, orphan.storageKey, time(ex, orphan.createdAt)],
  );
}

/** Files left in a storage, oldest first. */
export async function listMediaOrphans(session: Session, storage: string): Promise<string[]> {
  const rows = await executorFor(session).all<{ storage_key: string }>(
    "SELECT storage_key FROM cms_media_orphans WHERE storage = ? ORDER BY created_at, storage_key",
    [storage],
  );
  return rows.map((row) => row.storage_key);
}

export async function deleteMediaOrphan(
  session: Session,
  storage: string,
  storageKey: string,
): Promise<void> {
  await executorFor(session).run(
    "DELETE FROM cms_media_orphans WHERE storage = ? AND storage_key = ?",
    [storage, storageKey],
  );
}

/** The outcome of `deleteMedia`. */
export type DeleteMediaResult = "deleted" | "missing" | "referenced";

/**
 * Deletes the row. A media item still referenced by a collection or singleton
 * table is refused by the foreign keys (`ON DELETE RESTRICT`, ADR 0015) and
 * gives `referenced`; on Postgres the open transaction is then unusable and
 * must be rolled back.
 */
export async function deleteMedia(session: Session, id: string): Promise<DeleteMediaResult> {
  if (!isUuid(id)) return "missing";
  try {
    const deleted = await executorFor(session).run("DELETE FROM cms_media WHERE id = ?", [id]);
    return deleted > 0 ? "deleted" : "missing";
  } catch (error) {
    if (isForeignKeyViolation(error)) return "referenced";
    throw error;
  }
}

/**
 * SQLite: `SQLITE_CONSTRAINT_FOREIGNKEY`. Postgres: `restrict_violation`
 * (23001) for `ON DELETE RESTRICT`, `foreign_key_violation` (23503) otherwise.
 */
function isForeignKeyViolation(error: unknown): boolean {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    const code = (current as { code?: unknown; errcode?: unknown }).code;
    const errcode = (current as { errcode?: unknown }).errcode;
    if (code === "23001" || code === "23503" || errcode === 787) return true;
    if (/FOREIGN KEY constraint failed/i.test(current.message)) return true;
  }
  return false;
}

/**
 * Finds the entries and singletons that reference a media item, in the
 * tables of the given definitions (main, join and child tables).
 */
export async function findMediaReferences(
  session: Session,
  id: string,
  tableSets: readonly TableSet[],
): Promise<MediaReferences> {
  const references: MediaReferences = { entries: [], singletons: [] };
  if (!isUuid(id)) return references;
  const ex = executorFor(session);
  const seen = new Set<string>();
  const addEntry = (row: { id: unknown; deleted_at: unknown }, collection: string) => {
    const entryId = String(row.id);
    if (seen.has(entryId)) return;
    seen.add(entryId);
    references.entries.push({
      id: entryId,
      collection,
      trashed: row.deleted_at !== null && row.deleted_at !== undefined,
    });
  };
  // Images inside rich text, of every definition.
  const inEntries = await ex.all<{ id: unknown; deleted_at: unknown; collection: string }>(
    "SELECT DISTINCT e.id AS id, e.deleted_at AS deleted_at, e.collection AS collection FROM cms_content_media m JOIN cms_entries e ON e.id = m.entry_id WHERE m.media_id = ?",
    [id],
  );
  for (const row of inEntries) addEntry(row, row.collection);
  const inSingletons = await ex.all<{ singleton: string }>(
    "SELECT DISTINCT singleton FROM cms_content_media WHERE media_id = ? AND singleton IS NOT NULL ORDER BY singleton",
    [id],
  );
  references.singletons.push(...inSingletons.map((row) => row.singleton));
  for (const set of tableSets) {
    for (const table of set.tables) {
      const columns = table.foreignKeys
        .filter((fk) => fk.table === "cms_media")
        .flatMap((fk) => fk.columns);
      if (columns.length === 0) continue;
      const match = columns.map((column) => `t.${column} = ?`).join(" OR ");
      const params = columns.map(() => id);
      if (set.kind === "singleton") {
        const [row] = await ex.all(
          `SELECT 1 AS hit FROM ${table.name} t WHERE ${match} LIMIT 1`,
          params,
        );
        if (row !== undefined && !references.singletons.includes(set.slug)) {
          references.singletons.push(set.slug);
        }
        continue;
      }
      const rows = await ex.all<{ id: unknown; deleted_at: unknown }>(
        `SELECT DISTINCT e.id AS id, e.deleted_at AS deleted_at FROM ${table.name} t JOIN cms_entries e ON e.id = t.entry_id WHERE ${match}`,
        params,
      );
      for (const row of rows) addEntry(row, set.slug);
    }
  }
  return references;
}
