import {
  deleteTermRoutes,
  findRoute,
  getTerm,
  type PublicRoute,
  routeOfTerm,
  type Session,
  setTermRoute,
  termRouteCount,
  termSlugs,
} from "@coreleaf/db";
import { isReservedPath, resolveSlugSource, type Taxonomy, termPathOf } from "@coreleaf/schema";
import { ValidationError } from "./errors.ts";
import { readLocaleSettings } from "./locales.ts";
import type { RegisteredCollection } from "./registry.ts";
import type { SiteNotice } from "./site-notices.ts";

/**
 * The public paths of terms (ADR 0027): `/<taxonomy>/<term slug>`, in the
 * site's locale, for taxonomies with `routing`. They share the unique
 * `(locale, path)` index with entries and archives, so a term never takes a
 * path something else holds: the change that would is refused.
 */

const siteLocale = async (session: Session) => (await readLocaleSettings(session)).defaultLocale;

/** Finds a collection by slug, to name an entry by its title. */
export type CollectionLookup = (slug: string) => RegisteredCollection | undefined;

/** What holds a path, for a message: `the page "News"`, `the archive of Products`. */
export async function describeOwner(
  session: Session,
  owner: PublicRoute,
  collections: CollectionLookup,
): Promise<string> {
  switch (owner.kind) {
    case "entry": {
      const registered = collections(owner.collection);
      if (registered === undefined) return `an entry of "${owner.collection}"`;
      const { collection, repository } = registered;
      const stored = await repository.get(session, owner.entryId);
      const field = resolveSlugSource(collection);
      const value = field === null ? undefined : stored?.values[field];
      const title = typeof value === "string" && value.trim() !== "" ? value : stored?.record.slug;
      return `the ${collection.labels.singular.toLowerCase()} "${title ?? owner.entryId}"`;
    }
    case "archive": {
      const plural = collections(owner.collection)?.collection.labels.plural ?? owner.collection;
      return `the archive of ${plural}`;
    }
    case "term": {
      const term = await getTerm(session, owner.termId);
      return `the term "${term?.name ?? owner.termId}" of "${owner.taxonomy}"`;
    }
  }
}

/** Whether the taxonomy's term pages would be under a reserved prefix (`/media/…`). */
export const reservedTaxonomy = (taxonomy: Taxonomy) =>
  taxonomy.routing && isReservedPath(`/${taxonomy.slug}`);

/** The path a term should have, or `null` (no routing, or a reserved prefix). */
const wantedPath = (taxonomy: Taxonomy, slug: string) =>
  reservedTaxonomy(taxonomy) ? null : termPathOf(taxonomy, slug);

/** The owner of `path` when it is not this term, or `null`. */
async function otherOwner(
  session: Session,
  locale: string,
  path: string,
  termId: string,
): Promise<PublicRoute | null> {
  const owner = await findRoute(session, locale, path);
  return owner === null || (owner.kind === "term" && owner.termId === termId) ? null : owner;
}

/** A term's path that moved: where it was, for the slug history and its 301. */
export interface MovedTermRoute {
  locale: string;
  previous: string;
}

/**
 * Gives a term its path, in a taxonomy with routes. A path held by something
 * else is a `ValidationError` on `slug`, naming what holds it. Returns the
 * previous path when it moved.
 */
export async function syncTermRoute(
  session: Session,
  taxonomy: Taxonomy,
  term: { id: string; slug: string },
  collections: CollectionLookup,
): Promise<MovedTermRoute | null> {
  const path = wantedPath(taxonomy, term.slug);
  if (path === null) return null;
  const locale = await siteLocale(session);
  const current = await routeOfTerm(session, term.id, locale);
  if (current?.path === path) return null;
  const owner = await otherOwner(session, locale, path, term.id);
  if (owner !== null) {
    throw ValidationError.at(
      ["slug"],
      `${path} is used by ${await describeOwner(session, owner, collections)}`,
      "route_taken",
    );
  }
  await setTermRoute(session, { termId: term.id, locale, path });
  return current === null ? null : { locale, previous: current.path };
}

/** Paths the terms of a taxonomy would take that something else holds. */
export async function termRouteConflicts(
  session: Session,
  taxonomy: Taxonomy,
  collections: CollectionLookup,
): Promise<string[]> {
  const locale = await siteLocale(session);
  const conflicts: string[] = [];
  for (const term of await termSlugs(session, taxonomy.slug)) {
    const path = wantedPath(taxonomy, term.slug);
    if (path === null) continue;
    const owner = await otherOwner(session, locale, path, term.id);
    if (owner !== null) {
      conflicts.push(`${path} is used by ${await describeOwner(session, owner, collections)}`);
    }
  }
  return conflicts;
}

/**
 * Brings the term routes of a taxonomy in line with it, writing only what
 * differs: nothing when nothing is missing. A term whose path something else
 * holds stays without a page; that, and a taxonomy under a reserved prefix,
 * are returned as notices.
 */
export async function reconcileTermRoutes(
  session: Session,
  taxonomy: Taxonomy,
  collections: CollectionLookup,
): Promise<SiteNotice[]> {
  const notices: SiteNotice[] = [];
  if (reservedTaxonomy(taxonomy)) {
    notices.push({
      code: "taxonomy_reserved_slug",
      subject: `taxonomy:${taxonomy.slug}`,
      message: `The terms of "${taxonomy.slug}" have no public pages: /${taxonomy.slug} is a reserved prefix. Rename the taxonomy or set routing: false`,
    });
  }
  const routed = taxonomy.routing && !reservedTaxonomy(taxonomy);
  if (!routed) {
    if ((await termRouteCount(session, taxonomy.slug)) > 0) {
      await deleteTermRoutes(session, taxonomy.slug);
    }
    return notices;
  }
  const locale = await siteLocale(session);
  for (const term of await termSlugs(session, taxonomy.slug)) {
    const path = wantedPath(taxonomy, term.slug);
    if (path === null) continue;
    const current = await routeOfTerm(session, term.id, locale);
    if (current?.path === path) continue;
    const owner = await otherOwner(session, locale, path, term.id);
    if (owner === null) {
      await setTermRoute(session, { termId: term.id, locale, path });
      continue;
    }
    notices.push({
      code: "term_route_taken",
      subject: `term:${term.id}`,
      message: `The term "${term.slug}" of "${taxonomy.slug}" has no public page: ${path} is used by ${await describeOwner(session, owner, collections)}`,
    });
  }
  return notices;
}
