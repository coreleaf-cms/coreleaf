import {
  type Database,
  publishedEntryPage,
  routeOfEntry,
  sessionOf,
  sitemapRoutes,
} from "@coreleaf/db";
import {
  archivePathOf,
  effectivePostsPage,
  type FilterParams,
  FRONT_PAGE_INDEX,
  type ReadingSettings,
  routePatternOf,
} from "@coreleaf/schema";
import { ANONYMOUS_ACTOR } from "./access.ts";
import type { EntriesService, Entry } from "./entries.ts";
import { readLocaleSettings } from "./locales.ts";
import {
  type PublicTarget,
  readReadingSettings,
  resolvePublicPath,
  servedFrontPage,
} from "./reading.ts";
import type { SchemaRegistry } from "./registry.ts";
import type { SettingsService } from "./settings.ts";

/** What a listing lists (ADR 0027). */
export type ListingSource =
  /** The site's index (ADR 0046): the served collection with the `index` role. */
  | { kind: "index" }
  | { kind: "archive"; collection: string }
  | { kind: "term"; taxonomy: string; termId: string };

export interface ListingPage {
  items: Entry[];
  total: number;
  /** At least 1: an empty listing has one page. */
  pages: number;
}

/** A path of the sitemap, and when what it shows last changed (`null`: unknown). */
export interface SitemapItem {
  path: string;
  lastmod: string | null;
}

/** Rows read at a time to build the sitemap. */
const SITEMAP_BATCH = 10_000;

/** What the public pipeline asks the core, with the visitor's access: published content only. */
export interface PublicSite {
  resolve(path: string): Promise<PublicTarget>;
  reading(): Promise<ReadingSettings>;
  locale(): Promise<string>;
  /** Page `page` (from 1) of a listing, newest first; `null` past the last page. */
  listing(source: ListingSource, page: number, filters?: FilterParams): Promise<ListingPage | null>;
  /**
   * Every public path, by path, `/` first: published entries outside the
   * trash, archives, and terms with a published entry. The static front
   * page's own path is left out (it redirects to `/`); the posts page and
   * `/` showing the index change with the index's newest entry.
   */
  sitemap(): Promise<SitemapItem[]>;
  /**
   * The served collection with the `index` role (ADR 0046), or `null`:
   * the front page and the posts page list it, `/feed.xml` serves it.
   */
  indexCollection(): string | null;
  /** The newest published entries of the site's index, at most `limit`; none without one. */
  latestOfIndex(limit: number): Promise<Entry[]>;
  /**
   * The path of the page that lists a collection (`page.listing_url`): for
   * the site's index, `/` while the front page lists it, else the posts
   * page; for another collection, its archive; `null` without one. With the
   * tags of the entries it depends on: renaming or unpublishing them changes it.
   */
  listingUrl(collection: string): Promise<{ url: string | null; tags: string[] }>;
}

export interface PublicSiteOptions {
  database: Database;
  registry: SchemaRegistry;
  entries: EntriesService;
  settings: SettingsService;
}

export function createPublicSite(options: PublicSiteOptions): PublicSite {
  const { database, registry, entries, settings } = options;
  const session = sessionOf(database);
  const reading = () => readReadingSettings((key) => settings.value(key));
  const locale = async () => (await readLocaleSettings(session)).defaultLocale;
  /** The one predicate of what is served (ADR 0044). */
  const served = (kind: "collection" | "taxonomy", slug: string) => registry.isServed(kind, slug);
  /** The site's index, when it has public URLs. */
  const index = (): string | null => {
    const slug = registry.indexCollection();
    return slug !== null && routed(slug) ? slug : null;
  };
  const indexed = (): string[] => {
    const slug = index();
    return slug === null ? [] : [slug];
  };
  /** Served collections only: a detached, unrouted or held collection lists nothing. */
  const routed = (slug: string) => {
    const registered = registry.collections.get(slug);
    return (
      registered !== undefined &&
      routePatternOf(registered.collection) !== null &&
      served("collection", slug)
    );
  };

  function collectionsOf(source: ListingSource): string[] {
    switch (source.kind) {
      case "index":
        return indexed();
      case "archive":
        return routed(source.collection) ? [source.collection] : [];
      case "term":
        return registry.collections
          .list()
          .filter(({ collection }) => collection.supports.taxonomies.includes(source.taxonomy))
          .map(({ collection }) => collection.slug)
          .filter(routed);
    }
  }

  async function load(items: readonly { id: string; collection: string }[]): Promise<Entry[]> {
    const loaded: Entry[] = [];
    for (const item of items) {
      loaded.push(await entries.get(item.collection, item.id, { actor: ANONYMOUS_ACTOR }));
    }
    return loaded;
  }

  return {
    async listingUrl(slug) {
      const registered = registry.collections.get(slug)?.collection;
      if (registered === undefined || !routed(slug)) return { url: null, tags: [] };
      if (index() !== slug) return { url: archivePathOf(registered), tags: [] };
      const settings = await reading();
      const front = settings["reading.frontPage"];
      const tags = front === FRONT_PAGE_INDEX ? [] : [`entry:${front}`];
      if ((await servedFrontPage(session, front, registry)) === null) return { url: "/", tags };
      const posts = effectivePostsPage(settings);
      if (posts === null) return { url: null, tags };
      const route = await routeOfEntry(session, posts);
      const shown =
        route !== null &&
        registry.canBeFrontPage(route.collection) &&
        served("collection", route.collection);
      return { url: shown ? route.path : null, tags: [...tags, `entry:${posts}`] };
    },
    async resolve(path) {
      return resolvePublicPath(session, path, await reading(), registry);
    },
    reading,
    locale,
    async listing(source, page, filters = {}) {
      const listed = source.kind === "index" ? index() : null;
      if (source.kind === "index" && listed === null) {
        // No index: an empty listing, one page.
        return page > 1 ? null : { items: [], total: 0, pages: 1 };
      }
      if (source.kind !== "term" && Object.keys(filters).length > 0) {
        const perPage = (await reading())["reading.perPage"];
        const { items, total } = await entries.list(
          source.kind === "index" ? (listed ?? "") : source.collection,
          {
            status: ["published"],
            locale: await locale(),
            orderBy: "publishedAt",
            direction: "desc",
            filters,
            limit: perPage,
            offset: (page - 1) * perPage,
          },
          { actor: ANONYMOUS_ACTOR },
        );
        const pages = Math.max(1, Math.ceil(total / perPage));
        return page > pages ? null : { items, total, pages };
      }
      const perPage = (await reading())["reading.perPage"];
      const { items, total } = await publishedEntryPage(session, {
        collections: collectionsOf(source),
        locale: await locale(),
        term: source.kind === "term" ? source.termId : undefined,
        limit: perPage,
        offset: (page - 1) * perPage,
      });
      const pages = Math.max(1, Math.ceil(total / perPage));
      if (page > pages) return null;
      return { items: await load(items), total, pages };
    },
    async sitemap() {
      const settings = await reading();
      const collections = registry.collections
        .list()
        .map(({ collection }) => collection.slug)
        .filter(routed);
      const routes = [];
      for (let offset = 0; ; offset += SITEMAP_BATCH) {
        const found = await sitemapRoutes(session, {
          locale: await locale(),
          collections,
          taxonomies: registry.taxonomies
            .list()
            .map(({ taxonomy }) => taxonomy.slug)
            .filter((slug) => served("taxonomy", slug)),
          limit: SITEMAP_BATCH,
          offset,
        });
        routes.push(...found.items);
        if (offset + SITEMAP_BATCH >= found.total) break;
      }
      const indexSlug = index();
      const newestPost = routes
        .filter((route) => route.kind === "entry" && route.collection === indexSlug)
        .reduce<string | null>(
          (newest, route) =>
            route.lastmod !== null && (newest === null || route.lastmod > newest)
              ? route.lastmod
              : newest,
          null,
        );
      const later = (a: string | null, b: string | null) =>
        a === null ? b : b === null ? a : a > b ? a : b;
      const front = settings["reading.frontPage"];
      const frontIsPage = front !== FRONT_PAGE_INDEX;
      const postsPage = frontIsPage ? settings["reading.postsPage"] : null;
      const frontRoute = frontIsPage ? routes.find((route) => route.entryId === front) : undefined;
      const items: SitemapItem[] = [
        {
          path: "/",
          // An unpublished front page leaves `/` to the posts.
          lastmod: frontRoute === undefined ? newestPost : frontRoute.lastmod,
        },
      ];
      for (const route of routes) {
        if (route.path === "/" || (frontIsPage && route.entryId === front)) continue;
        items.push({
          path: route.path,
          lastmod:
            postsPage !== null && route.entryId === postsPage
              ? later(route.lastmod, newestPost)
              : route.lastmod,
        });
      }
      return items;
    },
    indexCollection: index,
    async latestOfIndex(limit) {
      const collections = indexed();
      if (collections.length === 0) return [];
      const { items } = await publishedEntryPage(session, {
        collections,
        locale: await locale(),
        limit,
        offset: 0,
      });
      return load(items);
    },
  };
}
