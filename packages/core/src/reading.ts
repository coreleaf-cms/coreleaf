import {
  entryRecord,
  findRoute,
  lastHolderOfPath,
  routeOfEntry,
  routeOfTerm,
  type Session,
} from "@coreleaf/db";
import {
  DEFAULT_PER_PAGE,
  effectivePostsPage,
  FRONT_PAGE_INDEX,
  type ReadingSettings,
  readingIssues,
  SiteSettingsSchema,
} from "@coreleaf/schema";
import { readLocaleSettings } from "./locales.ts";
import type { SiteNotice } from "./site-notices.ts";

/** What a public path shows (ADR 0027), before any template is chosen. */
export type PublicTarget =
  /**
   * A permanent redirect to a current public path: the front page's own path
   * goes to `/`; an old path from the slug history to where its entry or term
   * is now (ADR 0027).
   */
  | { kind: "redirect"; location: string }
  | { kind: "front-page"; shows: "page"; entryId: string; collection: string }
  /** `/` showing the site's index (ADR 0046); without one, `/` is not found. */
  | { kind: "front-page"; shows: "index" }
  /** The posts page: the site's index; the entry's own content is ignored. */
  | { kind: "index-page"; entryId: string; collection: string }
  | { kind: "entry"; entryId: string; collection: string }
  | { kind: "archive"; collection: string }
  | { kind: "term"; termId: string; taxonomy: string }
  /**
   * `held`: a path of content whose plugin is not running (ADR 0044). It
   * stays reserved, so no redirect rule takes it.
   */
  | { kind: "not-found"; held?: true };

/** Whether a collection or taxonomy is served: the registry's `isServed` (ADR 0044). */
export type ServedPredicate = (kind: "collection" | "taxonomy", slug: string) => boolean;

/**
 * What Reading needs from the registry (ADR 0046): no collection is named,
 * the definitions' roles decide. The schema registry is one.
 */
export interface ReadingRoles {
  isServed(kind: "collection" | "taxonomy", slug: string): boolean;
  /** Whether entries of a collection may be the front page or the posts page (`frontPage`). */
  canBeFrontPage(collection: string): boolean;
  /** The served collection with `index`: the site's index, or `null` without one. */
  indexCollection(): string | null;
}

/**
 * The roles as they would be without some content types: what deactivating
 * the plugin that defines them would leave (ADR 0046).
 */
export function rolesWithout(
  roles: ReadingRoles,
  removed: readonly { kind: "collection" | "taxonomy"; slug: string }[],
): ReadingRoles {
  const gone = (kind: "collection" | "taxonomy", slug: string) =>
    removed.some((item) => item.kind === kind && item.slug === slug);
  return {
    isServed: (kind, slug) => !gone(kind, slug) && roles.isServed(kind, slug),
    canBeFrontPage: (collection) =>
      !gone("collection", collection) && roles.canBeFrontPage(collection),
    indexCollection: () => {
      const index = roles.indexCollection();
      return index === null || gone("collection", index) ? null : index;
    },
  };
}

/**
 * What `/` shows (ADR 0046): the chosen entry while it is served, else the
 * site's index, else nothing (a 404 and the `front_page_missing` notice).
 */
export type FrontPageShows = "page" | "index" | null;

export async function frontPageShows(
  session: Session,
  reading: Pick<ReadingSettings, "reading.frontPage">,
  roles: ReadingRoles,
): Promise<FrontPageShows> {
  if ((await servedFrontPage(session, reading["reading.frontPage"], roles)) !== null) return "page";
  return roles.indexCollection() === null ? null : "index";
}

/** The source of the `front_page_missing` notice. */
export const FRONT_PAGE_NOTICES = "front-page";

/** `front_page_missing` when `/` shows nothing: no served front page and no index. */
export async function frontPageNotices(
  session: Session,
  reading: Pick<ReadingSettings, "reading.frontPage">,
  roles: ReadingRoles,
): Promise<SiteNotice[]> {
  if ((await frontPageShows(session, reading, roles)) !== null) return [];
  return [
    {
      code: "front_page_missing",
      subject: "reading.frontPage",
      message:
        "The site has no front page: no published entry is chosen in Reading, and no collection is the site's index. Choose a page in Reading",
    },
  ];
}

/** The message of an id Reading cannot use: not an entry of a collection with `frontPage`. */
export const notFrontPageMessage = (id: string) =>
  `"${id}" is not an entry of a collection that can be the front page`;

/** Reads the Reading settings through `value`; an invalid stored value counts as its default. */
export async function readReadingSettings(
  value: (key: string) => Promise<unknown>,
): Promise<ReadingSettings> {
  const shape = SiteSettingsSchema.shape;
  const read = async <T>(key: keyof ReadingSettings, fallback: T) => {
    const parsed = shape[key].safeParse(await value(key));
    return parsed.success ? (parsed.data as T) : fallback;
  };
  return {
    "reading.frontPage": await read("reading.frontPage", FRONT_PAGE_INDEX),
    "reading.postsPage": await read<string | null>("reading.postsPage", null),
    "reading.perPage": await read("reading.perPage", DEFAULT_PER_PAGE),
    "reading.discourageSearchEngines": await read("reading.discourageSearchEngines", false),
  };
}

/**
 * What `cms.config.ts` sets for Reading and is not applied: the same entry as
 * front page and posts page (no posts page then), or an id that is not an
 * entry of a collection with `frontPage` outside the trash (`/` shows the
 * index). Settings changed in the admin are checked when they are set, so
 * only locked values can end up here.
 */
export async function readingNotices(
  session: Session,
  reading: Pick<ReadingSettings, "reading.frontPage" | "reading.postsPage">,
  isLocked: (key: string) => boolean,
  roles: Pick<ReadingRoles, "canBeFrontPage">,
): Promise<SiteNotice[]> {
  const notices: SiteNotice[] = [];
  for (const issue of readingIssues(reading)) {
    notices.push({
      code: "reading_not_applied",
      subject: issue.key,
      message: `${issue.message}: the posts page set in cms.config.ts is not applied`,
    });
  }
  for (const key of ["reading.frontPage", "reading.postsPage"] as const) {
    const id = reading[key];
    if (!isLocked(key) || id === null || id === FRONT_PAGE_INDEX) continue;
    const record = await entryRecord(session, id);
    if (record === null || !roles.canBeFrontPage(record.collection) || record.deletedAt !== null) {
      notices.push({
        code: "reading_not_applied",
        subject: key,
        message: `"${key}" in cms.config.ts: ${notFrontPageMessage(id)}; it is not applied`,
      });
    }
  }
  return notices;
}

/**
 * The collection of a front page entry served now: published, outside the
 * trash, of a served collection with `frontPage`; otherwise `null`.
 */
export async function servedFrontPage(
  session: Session,
  id: string | null,
  roles: ReadingRoles,
): Promise<string | null> {
  if (id === null || id === FRONT_PAGE_INDEX) return null;
  const route = await routeOfEntry(session, id);
  if (route === null) return null;
  return roles.canBeFrontPage(route.collection) && roles.isServed("collection", route.collection)
    ? route.collection
    : null;
}

/**
 * What a normalized public path shows, in the site's locale (ADR 0027):
 * `/` follows the front page setting, and shows the site's index when the
 * chosen entry is not served; the front page's own path redirects to `/`;
 * the posts page shows the site's index.
 */
export async function resolvePublicPath(
  session: Session,
  path: string,
  reading: Pick<ReadingSettings, "reading.frontPage" | "reading.postsPage">,
  roles: ReadingRoles,
): Promise<PublicTarget> {
  const served = roles.isServed.bind(roles);
  const front = reading["reading.frontPage"];
  const frontCollection = await servedFrontPage(session, front, roles);
  const frontIsPage = frontCollection !== null;
  if (path === "/") {
    if (frontCollection !== null) {
      return { kind: "front-page", shows: "page", entryId: front, collection: frontCollection };
    }
    // Neither a page nor an index: a 404, and the `front_page_missing` notice says why.
    return roles.indexCollection() === null
      ? { kind: "not-found" }
      : { kind: "front-page", shows: "index" };
  }
  const { defaultLocale } = await readLocaleSettings(session);
  const route = await findRoute(session, defaultLocale, path);
  if (route === null)
    return historyRedirect(session, defaultLocale, path, frontIsPage ? front : null, served);
  const held =
    route.kind === "term"
      ? !served("taxonomy", route.taxonomy)
      : !served("collection", route.collection);
  if (held) return { kind: "not-found", held: true };
  switch (route.kind) {
    case "archive":
      return { kind: "archive", collection: route.collection };
    case "term":
      return { kind: "term", termId: route.termId, taxonomy: route.taxonomy };
    case "entry": {
      if (route.entryId === front && frontIsPage) return { kind: "redirect", location: "/" };
      // Kept but ignored while the front page shows the index: a normal entry then.
      const postsPage = effectivePostsPage(reading);
      // Without an index, the posts page shows its own content: a page like any other.
      if (
        route.entryId === postsPage &&
        roles.canBeFrontPage(route.collection) &&
        roles.indexCollection() !== null
      ) {
        return { kind: "index-page", entryId: route.entryId, collection: route.collection };
      }
      return { kind: "entry", entryId: route.entryId, collection: route.collection };
    }
  }
}

/**
 * A path no longer in `cms_routes` that the slug history knows: 301 to the
 * current route of its last holder, which is always a path of `cms_routes`
 * (the front page's goes straight to `/`). One lookup, so a chain of renames
 * collapses and a cycle cannot loop; a holder without a route (trashed,
 * unpublished, deleted) is a 404.
 */
async function historyRedirect(
  session: Session,
  locale: string,
  path: string,
  frontPage: string | null,
  served: ServedPredicate,
): Promise<PublicTarget> {
  const holder = await lastHolderOfPath(session, locale, path);
  if (holder === null) return { kind: "not-found" };
  if (holder.type === "entry") {
    const route = await routeOfEntry(session, holder.id);
    if (route === null || route.locale !== locale || route.path === path) {
      return { kind: "not-found" };
    }
    // No 301 to content that is not served.
    if (!served("collection", route.collection)) return { kind: "not-found" };
    return { kind: "redirect", location: holder.id === frontPage ? "/" : route.path };
  }
  const route = await routeOfTerm(session, holder.id, locale);
  return route === null ||
    route.path === path ||
    (route.kind === "term" && !served("taxonomy", route.taxonomy))
    ? { kind: "not-found" }
    : { kind: "redirect", location: route.path };
}

/**
 * The public path of an entry (ADR 0034): published, outside the trash, of a
 * collection served now; `/` for the front page; otherwise `null`. Public
 * data, as a menu's link is: a plugin needs no permission for it.
 */
export async function publicEntryPath(
  session: Session,
  id: string,
  reading: Pick<ReadingSettings, "reading.frontPage">,
  roles: Pick<ReadingRoles, "isServed">,
): Promise<string | null> {
  const route = await routeOfEntry(session, id);
  if (route === null || !roles.isServed("collection", route.collection)) return null;
  return reading["reading.frontPage"] === id ? "/" : route.path;
}
