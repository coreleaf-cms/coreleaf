import {
  archiveRoute,
  childEntryIds,
  deleteArchiveRoutes,
  deleteRoute,
  deleteRoutesOfCollection,
  type EntryRecord,
  entryRecord,
  findRoute,
  type PublicRoute,
  publishedEntryIds,
  type RouteRecord,
  recordSlugChange,
  routeOfEntry,
  routesOfCollection,
  type Session,
  setArchiveRoute,
  setRoute,
  slugsLike,
} from "@coreleaf/db";
import {
  archivePathOf,
  type Collection,
  isReservedPath,
  RESERVED_ENTRY_SLUGS,
  type RouteParam,
  routeParamsOf,
  routePatternOf,
} from "@coreleaf/schema";
import { ConflictError } from "./errors.ts";
import { readLocaleSettings } from "./locales.ts";
import type { RegisteredCollection } from "./registry.ts";

/** The longest chain of parents followed for `:path`; deeper trees are refused. */
const MAX_DEPTH = 64;

/** What recomputing the routes of a collection would do (ADR 0016). */
export interface RoutesPreview {
  /** Published entries whose public path changes (gained, moved or lost). */
  changed: number;
  /** Entries with a generated slug that get a `-2`, `-3`… suffix to free their path. */
  suffixed: number;
  /** Entries with a slug written by hand whose path is taken: the change is refused. */
  conflicts: string[];
  /** The collection's archive (ADR 0027) appears or goes; going counts in `changed`. */
  archive: "added" | "removed" | null;
}

export interface RouteSyncOptions {
  /** The caller already recorded the old slug and path in the slug history. */
  historyWritten?: boolean | undefined;
  /** Recompute the routes of descendants too (the slug or parent changed). */
  descendants?: boolean | undefined;
  /** The route before a rebuild deleted it, for the slug history. */
  previous?: RouteRecord | null | undefined;
  /** The definition to use instead of the registered one (a definition being applied). */
  definition?: Collection | undefined;
}

export interface RouteSync {
  /** Brings the route of an entry in line with its state, in the caller's transaction. */
  sync(session: Session, entryId: string, options?: RouteSyncOptions): Promise<void>;
  /**
   * An entry's public path (ADR 0016): the served one (`live: true`), or the one
   * it would have if published now (`live: false`), with the rules of
   * publishing: today's date when it has none, the slugs of its ancestors, and
   * a `-2` suffix when a generated slug's path is taken. `null` when its
   * collection has no routes. Reads only.
   */
  routeOf(session: Session, record: EntryRecord): Promise<EntryRoute | null>;
  /** Dry run of a new definition: how the routes of its published entries would change. */
  preview(session: Session, collection: Collection): Promise<RoutesPreview>;
  /** Recomputes every route of a collection, its archive included, after its routing changed. */
  rebuild(session: Session, collection: Collection): Promise<void>;
  /** Removes the routes of a collection that is no longer served, its archive included. */
  drop(session: Session, collection: string): Promise<void>;
  /**
   * Whether the stored routes disagree with the collection: missing for some
   * published entry (re-enabled posts), or an archive missing or left over.
   */
  incomplete(session: Session, collection: Collection): Promise<boolean>;
}

/** An entry's public path, relative to the site's URL. */
export interface EntryRoute {
  path: string;
  /** Served now (in `cms_routes`), or the path it will have once published. */
  live: boolean;
}

export interface RouteSyncDependencies {
  collection(slug: string): RegisteredCollection | undefined;
  now(): Date;
}

/** The public path of an entry for a pattern; `slug` replaces the entry's own. */
export async function pathOf(
  session: Session,
  record: EntryRecord,
  pattern: string,
  slug: string = record.slug,
): Promise<string> {
  const params = routeParamsOf(pattern);
  const published = record.publishedAt === null ? null : new Date(record.publishedAt);
  const values: Partial<Record<RouteParam, string>> = { id: record.id, slug };
  if (published !== null) {
    values.year = String(published.getUTCFullYear());
    values.month = String(published.getUTCMonth() + 1).padStart(2, "0");
    values.day = String(published.getUTCDate()).padStart(2, "0");
  }
  if (params.includes("path"))
    values.path = (await ancestorSlugs(session, record)).concat(slug).join("/");
  return pattern
    .split("/")
    .map((segment) =>
      segment.startsWith(":") ? (values[segment.slice(1) as RouteParam] ?? "") : segment,
    )
    .join("/");
}

async function ancestorSlugs(session: Session, record: EntryRecord): Promise<string[]> {
  const slugs: string[] = [];
  let parent = record.parent;
  for (let depth = 0; parent !== null; depth += 1) {
    if (depth >= MAX_DEPTH)
      throw new ConflictError(`Pages can be nested at most ${MAX_DEPTH} levels deep`);
    const ancestor = await entryRecord(session, parent);
    if (ancestor === null) break;
    slugs.unshift(ancestor.slug);
    parent = ancestor.parent;
  }
  return slugs;
}

/** What holds a path, for an error message. */
function holderOf(owner: PublicRoute): string {
  switch (owner.kind) {
    case "entry":
      return `entry "${owner.entryId}" of "${owner.collection}"`;
    case "archive":
      return `the archive of "${owner.collection}"`;
    case "term":
      return `a term of "${owner.taxonomy}"`;
  }
}

const siteLocale = async (session: Session) => (await readLocaleSettings(session)).defaultLocale;

const routable = (record: EntryRecord) =>
  record.status === "published" && record.deletedAt === null;

export function createRouteSync(dependencies: RouteSyncDependencies): RouteSync {
  const { now } = dependencies;

  /** A free slug and path for an entry with a generated slug: `-2`, `-3`… */
  async function suffixed(
    session: Session,
    record: EntryRecord,
    pattern: string,
    taken: (path: string) => Promise<boolean>,
  ): Promise<{ slug: string; path: string }> {
    const usedSlugs = new Set(
      await slugsLike(session, record.collection, record.locale, record.slug, record.id),
    );
    for (let n = 2; ; n += 1) {
      const slug = `${record.slug}-${n}`;
      if (usedSlugs.has(slug) || (RESERVED_ENTRY_SLUGS as readonly string[]).includes(slug))
        continue;
      const path = await pathOf(session, record, pattern, slug);
      if (!(await taken(path))) return { slug, path };
    }
  }

  /** Held by anything but this entry: another entry, an archive or a term. */
  const occupied = (record: EntryRecord, owner: PublicRoute | null) =>
    owner !== null && !(owner.kind === "entry" && owner.entryId === record.id);

  /** A path that another entry holds, or that starts with a reserved prefix. */
  async function unavailable(session: Session, record: EntryRecord, path: string) {
    return isReservedPath(path) || occupied(record, await findRoute(session, record.locale, path));
  }

  function conflict(record: EntryRecord, path: string, owner: PublicRoute | null): ConflictError {
    const holder =
      owner === null ? "is reserved by the system" : `already belongs to ${holderOf(owner)}`;
    return new ConflictError(`The URL "${path}" ${holder}; change the slug of "${record.slug}"`);
  }

  async function sync(
    session: Session,
    entryId: string,
    options: RouteSyncOptions = {},
  ): Promise<void> {
    const record = await entryRecord(session, entryId);
    if (record === null) return;
    const registered = dependencies.collection(record.collection);
    // A collection that is no longer served keeps no routes (`drop`).
    if (registered === undefined) return;
    const pattern = routePatternOf(options.definition ?? registered.collection);
    const old =
      options.previous !== undefined ? options.previous : await routeOfEntry(session, entryId);
    let cascade = options.descendants === true;

    if (pattern === null || !routable(record)) {
      if (old !== null) await deleteRoute(session, entryId);
    } else {
      let slug = record.slug;
      let path = await pathOf(session, record, pattern);
      if (old?.path !== path || old.locale !== record.locale) {
        if (await unavailable(session, record, path)) {
          if (record.slugManual) {
            throw conflict(record, path, await findRoute(session, record.locale, path));
          }
          ({ slug, path } = await suffixed(session, record, pattern, (candidate) =>
            unavailable(session, record, candidate),
          ));
          await registered.repository.update(session, entryId, { slug }, {}, now().toISOString());
          cascade = true;
        }
        await setRoute(session, {
          locale: record.locale,
          path,
          entryId,
          collection: record.collection,
        });
        if (old !== null && old.path !== path && options.historyWritten !== true) {
          await recordSlugChange(
            session,
            { type: "entry", id: entryId },
            record.slug,
            old.locale,
            now().toISOString(),
            old.path,
          );
        }
      }
    }

    if (cascade && pattern !== null && routeParamsOf(pattern).includes("path")) {
      for (const child of await childEntryIds(session, entryId)) {
        await sync(session, child, { descendants: true, definition: options.definition });
      }
    }
  }

  return {
    sync,

    async routeOf(session, record) {
      const registered = dependencies.collection(record.collection);
      if (registered === undefined) return null;
      const pattern = routePatternOf(registered.collection);
      if (pattern === null) return null;
      if (routable(record)) {
        const stored = await routeOfEntry(session, record.id);
        if (stored !== null) return { path: stored.path, live: true };
      }
      const planned = { ...record, publishedAt: record.publishedAt ?? now().toISOString() };
      let path = await pathOf(session, planned, pattern);
      if (!record.slugManual && (await unavailable(session, planned, path))) {
        ({ path } = await suffixed(session, planned, pattern, (candidate) =>
          unavailable(session, planned, candidate),
        ));
      }
      return { path, live: false };
    },

    async preview(session, collection) {
      const pattern = routePatternOf(collection);
      const result: RoutesPreview = { changed: 0, suffixed: 0, conflicts: [], archive: null };
      const current = new Map(
        (await routesOfCollection(session, collection.slug)).map((route) => [route.entryId, route]),
      );
      const claimed = new Set<string>();
      // The archive first: an entry of the collection that would take its
      // path is counted below like any other collision.
      const locale = await siteLocale(session);
      const archivePath = archivePathOf(collection);
      const archiveBefore = await archiveRoute(session, collection.slug, locale);
      if (archivePath === null) {
        if (archiveBefore !== null) {
          result.archive = "removed";
          result.changed += 1;
        }
      } else {
        if (archiveBefore === null) result.archive = "added";
        const owner = await findRoute(session, locale, archivePath);
        const ownEntry = owner?.kind === "entry" && owner.collection === collection.slug;
        if (owner !== null && owner.kind !== "archive" && !ownEntry) {
          result.conflicts.push(
            `the archive "${archivePath}" is already the URL of ${holderOf(owner)}`,
          );
        }
        claimed.add(`${locale}\n${archivePath}`);
      }
      const published = await publishedEntryIds(session, collection.slug);
      for (const id of published) {
        const record = await entryRecord(session, id);
        if (record === null) continue;
        const before = current.get(id);
        if (pattern === null) {
          if (before !== undefined) result.changed += 1;
          continue;
        }
        const path = await pathOf(session, record, pattern);
        if (before?.path !== path) result.changed += 1;
        const key = `${record.locale}\n${path}`;
        const owner = await findRoute(session, record.locale, path);
        // Entries of this collection are all recomputed: only others count.
        const takenElsewhere =
          isReservedPath(path) ||
          (owner !== null &&
            (owner.kind !== "entry" ||
              (owner.entryId !== id && owner.collection !== collection.slug)));
        if (claimed.has(key) || takenElsewhere) {
          if (record.slugManual) {
            result.conflicts.push(
              `"${record.slug}" (${record.locale}) would move to "${path}", which another entry already uses`,
            );
          } else {
            result.suffixed += 1;
          }
        }
        claimed.add(key);
      }
      for (const route of current.values()) {
        if (!published.includes(route.entryId)) result.changed += 1;
      }
      return result;
    },

    async rebuild(session, collection) {
      const previous = new Map(
        (await routesOfCollection(session, collection.slug)).map((route) => [route.entryId, route]),
      );
      await deleteRoutesOfCollection(session, collection.slug);
      await deleteArchiveRoutes(session, collection.slug);
      // Before the entries: one of them on the archive's path moves away.
      const archivePath = archivePathOf(collection);
      if (archivePath !== null) {
        const locale = await siteLocale(session);
        const owner = await findRoute(session, locale, archivePath);
        if (owner !== null) {
          throw new ConflictError(
            `The archive of "${collection.slug}" would be at "${archivePath}", which is already the URL of ${holderOf(owner)}`,
          );
        }
        await setArchiveRoute(session, { collection: collection.slug, locale, path: archivePath });
      }
      for (const id of await publishedEntryIds(session, collection.slug)) {
        await sync(session, id, { previous: previous.get(id) ?? null, definition: collection });
      }
    },

    async drop(session, collection) {
      await deleteRoutesOfCollection(session, collection);
      await deleteArchiveRoutes(session, collection);
    },

    async incomplete(session, collection) {
      const archivePath = archivePathOf(collection);
      const archive = await archiveRoute(session, collection.slug, await siteLocale(session));
      if ((archive?.path ?? null) !== archivePath) return true;
      const routes = await routesOfCollection(session, collection.slug);
      const published = await publishedEntryIds(session, collection.slug);
      return routes.length !== published.length;
    },
  };
}
