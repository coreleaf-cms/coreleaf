import { isReservedPath } from "@coreleaf/schema";
import { fromDatabaseValue } from "./collections/values.ts";
import { isUuid } from "./entries/queries.ts";
import { type EntryRecord, type EntryRow, toRecord } from "./entries/repository.ts";
import { executorFor, type Session } from "./session.ts";
import { uuidv7 } from "./uuid.ts";

/** The public path of a published entry (ADR 0016). */
export interface RouteRecord {
  locale: string;
  path: string;
  entryId: string;
  /** The entry's collection (from `cms_entries`; the route row does not repeat it). */
  collection: string;
}

/** Any public path of the site (ADR 0027): an entry, a collection archive or a term. */
export type PublicRoute =
  | ({ kind: "entry" } & RouteRecord)
  | { kind: "archive"; locale: string; path: string; collection: string }
  | { kind: "term"; locale: string; path: string; termId: string; taxonomy: string };

interface PublicRouteRow {
  kind: string;
  locale: string;
  path: string;
  entry_id: unknown;
  term_id: unknown;
  collection: string | null;
  entry_collection: string | null;
  taxonomy: string | null;
}

const PUBLIC_ROUTE_SELECT =
  "SELECT r.kind, r.locale, r.path, r.entry_id, r.term_id, r.collection, e.collection AS entry_collection, t.taxonomy FROM cms_routes r LEFT JOIN cms_entries e ON e.id = r.entry_id LEFT JOIN cms_terms t ON t.id = r.term_id";

function toPublicRoute(row: PublicRouteRow): PublicRoute {
  const { locale, path } = row;
  switch (row.kind) {
    case "archive":
      return { kind: "archive", locale, path, collection: row.collection ?? "" };
    case "term":
      return {
        kind: "term",
        locale,
        path,
        termId: String(row.term_id),
        taxonomy: row.taxonomy ?? "",
      };
    default:
      return {
        kind: "entry",
        locale,
        path,
        entryId: String(row.entry_id),
        collection: row.entry_collection ?? "",
      };
  }
}

const ENTRY_ROUTE_SELECT =
  "SELECT r.locale, r.path, r.entry_id, e.collection FROM cms_routes r JOIN cms_entries e ON e.id = r.entry_id WHERE r.kind = 'entry'";

interface RouteRow {
  locale: string;
  path: string;
  entry_id: unknown;
  collection: string;
}

const toRoute = (row: RouteRow): RouteRecord => ({
  locale: row.locale,
  path: row.path,
  entryId: String(row.entry_id),
  collection: row.collection,
});

/** What owns a path in a locale: an entry, an archive or a term. */
export async function findRoute(
  session: Session,
  locale: string,
  path: string,
): Promise<PublicRoute | null> {
  const [row] = await executorFor(session).all<PublicRouteRow>(
    `${PUBLIC_ROUTE_SELECT} WHERE r.locale = ? AND r.path = ?`,
    [locale, path],
  );
  return row === undefined ? null : toPublicRoute(row);
}

export async function routeOfEntry(session: Session, entryId: string): Promise<RouteRecord | null> {
  if (!isUuid(entryId)) return null;
  const [row] = await executorFor(session).all<RouteRow>(
    `${ENTRY_ROUTE_SELECT} AND r.entry_id = ?`,
    [entryId],
  );
  return row === undefined ? null : toRoute(row);
}

/** The entry routes of a collection. */
export async function routesOfCollection(
  session: Session,
  collection: string,
): Promise<RouteRecord[]> {
  const rows = await executorFor(session).all<RouteRow>(
    `${ENTRY_ROUTE_SELECT} AND e.collection = ? ORDER BY r.locale, r.path`,
    [collection],
  );
  return rows.map(toRoute);
}

/** A reserved prefix in a stored path is a bug of the caller, which resolves collisions. */
function assertNotReserved(path: string): void {
  if (isReservedPath(path)) {
    throw new Error(`The path "${path}" starts with a reserved prefix`);
  }
}

/**
 * Sets the path of an entry, replacing its previous one. A path owned by
 * anything else in the same locale fails on the unique index.
 */
export async function setRoute(session: Session, route: RouteRecord): Promise<void> {
  assertNotReserved(route.path);
  const ex = executorFor(session);
  const changed = await ex.run(
    "UPDATE cms_routes SET locale = ?, path = ? WHERE kind = 'entry' AND entry_id = ?",
    [route.locale, route.path, route.entryId],
  );
  if (changed > 0) return;
  await ex.run(
    "INSERT INTO cms_routes (id, locale, path, kind, entry_id) VALUES (?, ?, ?, 'entry', ?)",
    [uuidv7(), route.locale, route.path, route.entryId],
  );
}

/** Removes the path of an entry; returns whether it had one. */
export async function deleteRoute(session: Session, entryId: string): Promise<boolean> {
  if (!isUuid(entryId)) return false;
  return (
    (await executorFor(session).run(
      "DELETE FROM cms_routes WHERE kind = 'entry' AND entry_id = ?",
      [entryId],
    )) > 0
  );
}

/** The archive of a collection in a locale, or `null` without one. */
export async function archiveRoute(
  session: Session,
  collection: string,
  locale: string,
): Promise<PublicRoute | null> {
  const [row] = await executorFor(session).all<PublicRouteRow>(
    `${PUBLIC_ROUTE_SELECT} WHERE r.kind = 'archive' AND r.collection = ? AND r.locale = ?`,
    [collection, locale],
  );
  return row === undefined ? null : toPublicRoute(row);
}

/** Sets the archive path of a collection in a locale (ADR 0027). */
export async function setArchiveRoute(
  session: Session,
  route: { collection: string; locale: string; path: string },
): Promise<void> {
  assertNotReserved(route.path);
  const ex = executorFor(session);
  const changed = await ex.run(
    "UPDATE cms_routes SET path = ? WHERE kind = 'archive' AND collection = ? AND locale = ?",
    [route.path, route.collection, route.locale],
  );
  if (changed > 0) return;
  await ex.run(
    "INSERT INTO cms_routes (id, locale, path, kind, collection) VALUES (?, ?, ?, 'archive', ?)",
    [uuidv7(), route.locale, route.path, route.collection],
  );
}

/** Removes the archive of a collection, every locale; returns how many paths went. */
export async function deleteArchiveRoutes(session: Session, collection: string): Promise<number> {
  return executorFor(session).run(
    "DELETE FROM cms_routes WHERE kind = 'archive' AND collection = ?",
    [collection],
  );
}

/** The route of a term in a locale, or `null`. */
export async function routeOfTerm(
  session: Session,
  termId: string,
  locale: string,
): Promise<PublicRoute | null> {
  if (!isUuid(termId)) return null;
  const [row] = await executorFor(session).all<PublicRouteRow>(
    `${PUBLIC_ROUTE_SELECT} WHERE r.kind = 'term' AND r.term_id = ? AND r.locale = ?`,
    [termId, locale],
  );
  return row === undefined ? null : toPublicRoute(row);
}

/** A term as a page shows it: its name, slug and path in a locale (`null` without one). */
export interface PublicTermRecord {
  id: string;
  taxonomy: string;
  name: string;
  slug: string;
  path: string | null;
}

/**
 * Terms by id with their path in a locale, in one query; ids without a term
 * are left out (ADR 0027).
 */
export async function publicTermsByIds(
  session: Session,
  ids: readonly string[],
  locale: string,
): Promise<PublicTermRecord[]> {
  const wanted = [...new Set(ids)].filter(isUuid);
  if (wanted.length === 0) return [];
  const rows = await executorFor(session).all<{
    id: string;
    taxonomy: string;
    name: string;
    slug: string;
    path: string | null;
  }>(
    `SELECT t.id, t.taxonomy, t.name, t.slug, r.path FROM cms_terms t LEFT JOIN cms_routes r ON r.kind = 'term' AND r.term_id = t.id AND r.locale = ? WHERE t.id IN (${wanted.map(() => "?").join(", ")})`,
    [locale, ...wanted],
  );
  return rows.map((row) => ({
    id: String(row.id),
    taxonomy: row.taxonomy,
    name: row.name,
    slug: row.slug,
    path: row.path ?? null,
  }));
}

/** Sets the path of a term in a locale (ADR 0027). */
export async function setTermRoute(
  session: Session,
  route: { termId: string; locale: string; path: string },
): Promise<void> {
  assertNotReserved(route.path);
  const ex = executorFor(session);
  const changed = await ex.run(
    "UPDATE cms_routes SET path = ? WHERE kind = 'term' AND term_id = ? AND locale = ?",
    [route.path, route.termId, route.locale],
  );
  if (changed > 0) return;
  await ex.run(
    "INSERT INTO cms_routes (id, locale, path, kind, term_id) VALUES (?, ?, ?, 'term', ?)",
    [uuidv7(), route.locale, route.path, route.termId],
  );
}

/** How many paths a collection holds: its entries' and its archive's. */
export async function collectionRouteCount(session: Session, collection: string): Promise<number> {
  const [row] = await executorFor(session).all<{ n: number | string }>(
    "SELECT count(*) AS n FROM cms_routes r LEFT JOIN cms_entries e ON e.id = r.entry_id WHERE (r.kind = 'entry' AND e.collection = ?) OR (r.kind = 'archive' AND r.collection = ?)",
    [collection, collection],
  );
  return Number(row?.n ?? 0);
}

/** How many terms of a taxonomy have a route. */
export async function termRouteCount(session: Session, taxonomy: string): Promise<number> {
  const [row] = await executorFor(session).all<{ n: number | string }>(
    "SELECT count(*) AS n FROM cms_routes r JOIN cms_terms t ON t.id = r.term_id WHERE r.kind = 'term' AND t.taxonomy = ?",
    [taxonomy],
  );
  return Number(row?.n ?? 0);
}

/** Removes the routes of the terms of a taxonomy; returns how many paths went. */
export async function deleteTermRoutes(session: Session, taxonomy: string): Promise<number> {
  return executorFor(session).run(
    "DELETE FROM cms_routes WHERE kind = 'term' AND term_id IN (SELECT id FROM cms_terms WHERE taxonomy = ?)",
    [taxonomy],
  );
}

/** The `cms_entries` row of an entry, without its field values. */
export async function entryRecord(session: Session, id: string): Promise<EntryRecord | null> {
  if (!isUuid(id)) return null;
  const ex = executorFor(session);
  const [row] = await ex.all<EntryRow>("SELECT * FROM cms_entries WHERE id = ?", [id]);
  return row === undefined ? null : toRecord(ex, row);
}

/** Ids of the direct children of an entry, trashed ones included. */
export async function childEntryIds(session: Session, parent: string): Promise<string[]> {
  if (!isUuid(parent)) return [];
  const rows = await executorFor(session).all<{ id: unknown }>(
    "SELECT id FROM cms_entries WHERE parent = ? ORDER BY id",
    [parent],
  );
  return rows.map((row) => String(row.id));
}

/**
 * Ids of the entries under `parent` (`null`: top level) of a collection and
 * locale, trashed ones included, in their order: by position (none last),
 * then by creation.
 */
export async function siblingEntryIds(
  session: Session,
  collection: string,
  locale: string,
  parent: string | null,
): Promise<string[]> {
  if (parent !== null && !isUuid(parent)) return [];
  const rows = await executorFor(session).all<{ id: unknown }>(
    `SELECT id FROM cms_entries WHERE collection = ? AND locale = ? AND ${parent === null ? "parent IS NULL" : "parent = ?"} ORDER BY CASE WHEN position IS NULL THEN 1 ELSE 0 END, position, created_at, id`,
    parent === null ? [collection, locale] : [collection, locale, parent],
  );
  return rows.map((row) => String(row.id));
}

/**
 * Sets the positions of entries, `0…n-1` in the order given. Only the order
 * changes: versions, update times and revisions are not touched.
 */
export async function setEntryPositions(session: Session, ids: readonly string[]): Promise<void> {
  const ex = executorFor(session);
  for (const [position, id] of ids.entries()) {
    await ex.run(
      "UPDATE cms_entries SET position = ? WHERE id = ? AND (position IS NULL OR position <> ?)",
      [position, id, position],
    );
  }
}

/** Ids of the published entries of a collection outside the trash, every locale. */
export async function publishedEntryIds(session: Session, collection: string): Promise<string[]> {
  const rows = await executorFor(session).all<{ id: unknown }>(
    "SELECT id FROM cms_entries WHERE collection = ? AND status = 'published' AND deleted_at IS NULL ORDER BY published_at, id",
    [collection],
  );
  return rows.map((row) => String(row.id));
}

/** Removes the entry routes of a collection (detached collections, rebuilds). */
export async function deleteRoutesOfCollection(
  session: Session,
  collection: string,
): Promise<number> {
  return executorFor(session).run(
    "DELETE FROM cms_routes WHERE kind = 'entry' AND entry_id IN (SELECT id FROM cms_entries WHERE collection = ?)",
    [collection],
  );
}

/** The subject that last held a path in a locale, from the slug history (ADR 0027). */
export async function lastHolderOfPath(
  session: Session,
  locale: string,
  path: string,
): Promise<{ type: "entry" | "term"; id: string } | null> {
  const [row] = await executorFor(session).all<{ subject_type: string; subject_id: unknown }>(
    "SELECT subject_type, subject_id FROM cms_slug_history WHERE locale = ? AND path = ? ORDER BY changed_at DESC, id DESC LIMIT 1",
    [locale, path],
  );
  if (row === undefined) return null;
  return { type: row.subject_type === "term" ? "term" : "entry", id: String(row.subject_id) };
}

/**
 * A page of the published entries outside the trash of some collections in a
 * locale, newest first; with `term`, only those it is assigned to. For the
 * public listings: the posts' index, archives and term pages.
 */
export async function publishedEntryPage(
  session: Session,
  query: {
    collections: readonly string[];
    locale: string;
    term?: string | undefined;
    limit: number;
    offset: number;
  },
): Promise<{ items: { id: string; collection: string }[]; total: number }> {
  if (query.collections.length === 0) return { items: [], total: 0 };
  if (query.term !== undefined && !isUuid(query.term)) return { items: [], total: 0 };
  const ex = executorFor(session);
  const marks = query.collections.map(() => "?").join(", ");
  const from = `FROM cms_entries e${query.term === undefined ? "" : " JOIN cms_entry_terms t ON t.entry_id = e.id AND t.term_id = ?"} WHERE e.collection IN (${marks}) AND e.locale = ? AND e.status = 'published' AND e.deleted_at IS NULL`;
  const params = [
    ...(query.term === undefined ? [] : [query.term]),
    ...query.collections,
    query.locale,
  ];
  const [count] = await ex.all<{ n: unknown }>(`SELECT count(*) AS n ${from}`, params);
  const rows = await ex.all<{ id: unknown; collection: string }>(
    `SELECT e.id, e.collection ${from} ORDER BY e.published_at DESC, e.id DESC LIMIT ? OFFSET ?`,
    [...params, query.limit, query.offset],
  );
  return {
    items: rows.map((row) => ({ id: String(row.id), collection: row.collection })),
    total: Number(count?.n ?? 0),
  };
}

/** A path the sitemap lists (ADR 0027). */
export interface SitemapRoute {
  kind: "entry" | "archive" | "term";
  path: string;
  /** The entry's `updatedAt`; a listing's, its newest entry's; `null`: an empty archive. */
  lastmod: string | null;
  /** The entry, for `kind: "entry"`. */
  entryId: string | null;
  /** The entry's or the archive's collection; `null` for a term. */
  collection: string | null;
}

/**
 * The public paths of a locale for the sitemap, by path: entries published
 * and outside the trash, archives, and terms with at least one such entry,
 * only of `collections` (those with routes) and, when given, of `taxonomies`.
 * With `limit` and `offset`, a part of them, and how many there are in all.
 */
export async function sitemapRoutes(
  session: Session,
  query: {
    locale: string;
    collections: readonly string[];
    taxonomies?: readonly string[] | undefined;
    limit: number;
    offset: number;
  },
): Promise<{ items: SitemapRoute[]; total: number }> {
  if (query.collections.length === 0) return { items: [], total: 0 };
  const ex = executorFor(session);
  const marks = query.collections.map(() => "?").join(", ");
  const taxonomies = query.taxonomies;
  const termFilter =
    taxonomies === undefined
      ? ""
      : taxonomies.length === 0
        ? " AND 1 = 0"
        : ` AND r.term_id IN (SELECT id FROM cms_terms WHERE taxonomy IN (${taxonomies.map(() => "?").join(", ")}))`;
  const published = `SELECT id, collection, updated_at FROM cms_entries WHERE status = 'published' AND deleted_at IS NULL AND locale = ? AND collection IN (${marks})`;
  const routes = `WITH pub AS (${published})
SELECT * FROM (
  SELECT 'entry' AS kind, r.path, p.updated_at AS lastmod, r.entry_id AS entry_id, p.collection AS collection
    FROM cms_routes r JOIN pub p ON p.id = r.entry_id WHERE r.kind = 'entry' AND r.locale = ?
  UNION ALL
  SELECT 'archive', r.path, (SELECT max(p.updated_at) FROM pub p WHERE p.collection = r.collection), NULL, r.collection
    FROM cms_routes r WHERE r.kind = 'archive' AND r.locale = ? AND r.collection IN (${marks})
  UNION ALL
  SELECT 'term', r.path, (SELECT max(p.updated_at) FROM pub p JOIN cms_entry_terms et ON et.entry_id = p.id WHERE et.term_id = r.term_id), NULL, NULL
    FROM cms_routes r WHERE r.kind = 'term' AND r.locale = ?${termFilter}
) s WHERE s.lastmod IS NOT NULL OR s.kind = 'archive'`;
  const params = [
    query.locale,
    ...query.collections,
    query.locale,
    query.locale,
    ...query.collections,
    query.locale,
    ...(taxonomies ?? []),
  ];
  const [count] = await ex.all<{ n: unknown }>(`SELECT count(*) AS n FROM (${routes}) c`, params);
  const rows = await ex.all<{
    kind: string;
    path: string;
    lastmod: unknown;
    entry_id: unknown;
    collection: string | null;
  }>(`${routes} ORDER BY s.path LIMIT ? OFFSET ?`, [...params, query.limit, query.offset]);
  return {
    items: rows.map((row) => ({
      kind: row.kind === "archive" || row.kind === "term" ? row.kind : "entry",
      path: row.path,
      lastmod:
        row.lastmod === null || row.lastmod === undefined
          ? null
          : (fromDatabaseValue(ex.dialect, { kind: "timestamp" }, row.lastmod) as string),
      entryId: row.entry_id === null || row.entry_id === undefined ? null : String(row.entry_id),
      collection: row.collection ?? null,
    })),
    total: Number(count?.n ?? 0),
  };
}
