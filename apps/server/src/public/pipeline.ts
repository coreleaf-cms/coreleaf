import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
// The public site (ADR 0027): every GET or HEAD outside the reserved prefixes.
import {
  type ActiveTheme,
  ANONYMOUS_ACTOR,
  type EntriesService,
  type Entry,
  entryPreview,
  entrySeo,
  type ListingSource,
  type PublicEntryShape,
  type PublicSite,
  type PublicTarget,
  type RunningBlockLoader,
  type SchemaRegistry,
  type SettingsService,
  type TemplateData,
  type TermsService,
  themeSettingValues,
} from "@coreleaf/core";
import {
  type HeadElement,
  type PluginHeadData,
  type PluginHeadPage,
  type Queries,
  type QueryContext,
  queriesFor,
} from "@coreleaf/plugin-kit";
import {
  type NodeRender,
  type PageNoticeLog,
  type RenderErrorLog,
  type RouteEntryInput,
  renderCorePage,
  renderPage,
  type SeoHead,
  SITE_ICON_PATHS,
  selectTemplate,
  type TemplateTarget,
  type ThemeDataInput,
  type ThemeDataSources,
  type ThemeRenderContext,
  type UnknownTypeLog,
} from "@coreleaf/render";
import {
  type Collection,
  DEFAULT_MAP_URL_TEMPLATE,
  type EntryPreview,
  type Field,
  type FilterParams,
  type PageNoticeCode,
  type PublicField,
  type PublicFields,
  type PublicMedia,
  type PublicTerm,
  parseFilters,
  publicField,
  publicFields,
  resolveSlugSource,
  routePatternOf,
  type Singleton,
  type SocialLink,
  themeSettingKey,
} from "@coreleaf/schema";
import type { EntryResponse, TermResponse } from "@coreleaf/sdk";
import type { Context } from "hono";
import type { ErrorLogger } from "../http/errors.ts";
import type { PageFiles, SiteAssets } from "./assets.ts";
import {
  BLOCK_LOAD_LIMITS,
  type BlockNotice,
  type LoadDocument,
  loadBlocks,
} from "./block-loads.ts";
import { PUBLIC_SECURITY_HEADERS, publicContentSecurityPolicy } from "./csp.ts";
import { type Dimensions, dimensionSuffix, type VisitorValues } from "./dimensions.ts";
import {
  defaultFeedDescription,
  FEED_PATH,
  FEED_SIZE,
  type FeedItem,
  ROBOTS_PATH,
  RSS_TYPE,
  robotsTxt,
  rssXml,
  SITEMAP_MAX_URLS,
  SITEMAP_PART,
  SITEMAP_PATH,
  sitemapIndexXml,
  sitemapXml,
  TEXT_TYPE,
  XML_TYPE,
} from "./feeds.ts";
import {
  liquidNodes,
  liquidResults,
  liquidRichText,
  renderLiquidBody,
  renderLiquidError,
} from "./liquid-page.ts";
import { type CachedPage, keyWith, type PageCache } from "./page-cache.ts";
import { previewBar, previewText, unknownBlockNotice } from "./preview.ts";
import type { SiteIcons } from "./site-icon.ts";
import type { PublicVisitor } from "./visitor.ts";

/** A preview's render (ADR 0027): its text's language. */
interface PreviewRender {
  text: ReturnType<typeof previewText>;
}

export interface PublicPipelineOptions {
  site: PublicSite;
  entries: EntriesService;
  terms: TermsService;
  settings: SettingsService;
  registry: SchemaRegistry;
  /** An entry in the API's shape, for templates. */
  respond(entry: Entry): Promise<EntryResponse>;
  /** The active theme; `null` when not even the base theme loads (ADR 0026). */
  theme: () => ActiveTheme | null;
  /** The theme's files and the tokens' stylesheet (ADR 0029). */
  assets: SiteAssets;
  /** The site's own URL (`CMS_BASE_URL`): every absolute URL starts with it, never with `Host`. */
  baseUrl: string;
  mediaOrigin?: string | undefined;
  /**
   * In development only: what the 503 adds when the site has no theme, such
   * as how to build the base theme. Never set in production, where the 503
   * gives no details.
   */
  unavailableHint?: (() => string | null) | undefined;
  renderErrors: RenderErrorLog;
  /** Runs the queries of templates and the layout (ADR 0027). */
  data: TemplateData;
  /** Node and mark types without a component, counted with the page's path. */
  unknownTypes: UnknownTypeLog;
  /**
   * The renders of plugins' blocks (ADR 0036): a running plugin's, or
   * nothing for a plugin that is not running, which is not an unknown type.
   */
  blockRenders?: (() => Readonly<Record<string, NodeRender>>) | undefined;
  /** The running plugins' blocks with a load phase (ADR 0036), by node type. */
  blockLoaders?: (() => ReadonlyMap<string, RunningBlockLoader>) | undefined;
  /**
   * What running plugins add to a page's head (`render:head`, ADR 0038),
   * already checked, and the tags of the plugins that added it.
   */
  head?:
    | ((page: PluginHeadData) => Promise<{
        elements: readonly HeadElement[];
        tags: readonly string[];
      }>)
    | undefined;
  /**
   * The running plugins' redirect rules (ADR 0038), for a path no route nor
   * slug history holds; from memory.
   */
  redirect?: ((path: string) => { location: string; status: 301 | 302 } | null) | undefined;
  /** What a page's render worked around: missing media, fields that are not rich text… */
  pageNotices: PageNoticeLog;
  /**
   * Each page rendered with a 200, by its cache key and with its tags: the
   * page cache's input (task 5). Never a 404, a 500 or a redirect.
   *
   * @internal The tags API for plugins is designed in phase 4.
   */
  onRendered?: ((page: RenderedPage) => void) | undefined;
  /**
   * The page cache (ADR 0028). Without it, every request renders. Pages are
   * served and stored for anonymous visitors and members, never for editors.
   */
  cache?: PageCache | undefined;
  /** Who asks, from the session's signed cookie (ADR 0042); anonymous without it. */
  visitor?: ((headers: Headers) => Promise<PublicVisitor>) | undefined;
  /** The running plugins' visitor dimensions (ADR 0042). */
  dimensions?: Dimensions | undefined;
  logger: ErrorLogger;
  /** Where an island that will not hydrate is logged (its notice goes to System too). */
  warn?: ((message: string) => void) | undefined;
  now?: (() => Date) | undefined;
  /** URLs per sitemap file (default 50,000): lowered by tests to see the index. */
  sitemapMaxUrls?: number | undefined;
  /** The site's icon, at the sizes of `SITE_ICON_PATHS` (ADR 0027, amended). */
  icons?: SiteIcons | undefined;
}

/** A page the pipeline rendered with a 200, with the tags of everything it shows. */
export interface RenderedPage {
  /** The cache key (`pageCacheKey`): the locale, the path and the parameters the render read. */
  key: string;
  /** Sorted, each once: `entry:<id>`, `collection:<slug>`, `media:<id>`, `settings`… */
  tags: string[];
}

/**
 * The cache key of a page (phase 3, ADR 0027): the locale, the normalized
 * path and only the parameters the render reads, sorted. Today that is
 * `page` when its owner (the listing or a paginated query) shows a page
 * after the first; any other parameter is ignored, so it cannot split the
 * cache.
 */
export function pageCacheKey(
  locale: string,
  path: string,
  page: number | null,
  filters: FilterParams = {},
): string {
  const params = new Map<string, string>();
  if (page !== null && page !== 1) params.set("page", String(page));
  for (const [name, values] of Object.entries(filters))
    params.set(name, JSON.stringify(Array.isArray(values) ? values : [values]));
  return keyWith(`${locale} ${path}`, params);
}

const ALLOW = "GET, HEAD";

/** The public fields of a definition, once per definition (a change makes a new object). */
const publicFieldsCache = new WeakMap<Collection | Singleton, PublicFields>();
function publicFieldsOf(definition: Collection | Singleton): PublicFields {
  let fields = publicFieldsCache.get(definition);
  if (fields === undefined) {
    fields = publicFields(definition);
    publicFieldsCache.set(definition, fields);
  }
  return fields;
}
/** Seconds a visitor is asked to wait while the site has no theme. */
const RETRY_AFTER = "300";

/**
 * A route's page before its render: its entry as loaded, without its
 * relations expanded, and the tags of what the route shows besides its
 * entry, term and listing (the posts page whose title heads the index).
 */
interface PublicPage {
  readonly site: PageSite;
  readonly path: string;
  readonly target: TemplateTarget;
  readonly entry?: EntryResponse | undefined;
  readonly term?: TermResponse | undefined;
  readonly listing?: Listing | undefined;
  readonly ownTags?: readonly string[] | undefined;
}

/** The site as a page sees it. */
interface PageSite {
  readonly name: string | null;
  /** `site.tagline`, or `null` when it is empty. */
  readonly tagline: string | null;
  /** External map link template, never remote tiles. */
  readonly mapLinkTemplate?: string;
  readonly url: string;
  readonly locale: string;
  /** `site.logo`: a media item's id, or `null` (ADR 0058, amended). */
  readonly logo: string | null;
  /** `site.icon`: a media item's id, or `null` (ADR 0027, amended). */
  readonly icon: string | null;
  /** `site.social`, in the admin's order. */
  readonly social: readonly SocialLink[];
}

/** An entry of a listing, with its summary and image (ADR 0046). */
type ListedEntry = EntryResponse & {
  readonly preview: EntryPreview;
  /** Its terms, when the page's files read them (ADR 0027, amended). */
  readonly assignedTerms?: Readonly<Record<string, readonly PublicTerm[]>> | undefined;
};

/** A page of entries of a listing: the posts' index, an archive, a term (ADR 0027). */
interface Listing {
  /** The collection's public fields and normalized active filters. */
  readonly filterFields?: readonly PublicField[];
  readonly filters?: FilterParams;
  readonly filterTerms?: Readonly<Record<string, readonly { slug: string; name: string }[]>>;
  /** An archive's collection label (plural), a term's taxonomy label; `null` for the index. */
  readonly label: string | null;
  readonly items: readonly EntryResponse[];
  /** From 1. */
  readonly page: number;
  readonly pages: number;
  readonly total: number;
}

/** The route's own entry, its relations expanded and its terms with their pages. */
type RouteEntry = RouteEntryInput;

/**
 * The entries of a set's `entries` queries in a run's results, each with a
 * way to put them back with their terms (ADR 0027, amended).
 */
function entryListsOf(
  data: Record<string, unknown>,
  set: Queries,
): { items: PublicEntryShape[]; replace(items: readonly PublicEntryShape[]): void }[] {
  return Object.entries(set).flatMap(([name, query]) => {
    if (query.kind !== "entries") return [];
    const value = data[name];
    if (Array.isArray(value)) {
      const replace = (items: readonly PublicEntryShape[]) => {
        data[name] = items;
      };
      return [{ items: value as PublicEntryShape[], replace }];
    }
    if (typeof value !== "object" || value === null) return [];
    const page = value as { items?: unknown };
    if (!Array.isArray(page.items)) return [];
    return [
      {
        items: page.items as PublicEntryShape[],
        replace: (items) => {
          data[name] = { ...page, items };
        },
      },
    ];
  });
}

/** The paginated query of a set, if any. */
const paginatedIn = (queries: Queries): boolean =>
  Object.values(queries).some((query) => query.kind === "entries" && query.paginate === true);

/** What the core's filters read for a Liquid theme's page (ADR 0058). */
function liquidContext(
  theme: ActiveTheme,
  locale: string,
  timeZone: string,
  preview?: ThemeRenderContext["preview"],
): ThemeRenderContext {
  return {
    locale,
    timeZone,
    ...(preview !== undefined && { preview }),
    strings: theme.liquid?.strings ?? { defaultLocale: locale, byLocale: {} },
    assetUrl(path) {
      try {
        return theme.assets.url(path);
      } catch {
        return null;
      }
    },
  };
}

/** A positive page number; larger values are past any last page anyway. */
const PAGE = /^[1-9][0-9]{0,8}$/;

type Answer = {
  status: number;
  html: string | null;
  headers?: Record<string, string>;
  /** A 200 the cache may keep: its tags, the parameters and the visitor dimensions it read. */
  cacheable?: {
    tags: readonly string[];
    reads: readonly string[];
    dimensions?: readonly string[] | undefined;
  };
};

/** No dimension: no plugin declares one. */
const NO_VALUES: VisitorValues = { values: new Map(), failed: false };
/** Paths whose dimensions are remembered at once; the oldest go first. */
const DIMENSION_PATHS_MAX = 10_000;

/** How `?page` reaches a route that is not a listing: only a paginated query owns it there. */
interface PageRequest {
  /** The raw value, `null` without one. */
  raw: string | null;
  /** The query string without `page`, for the 301 of `?page=1`. */
  rest: URLSearchParams;
}

export function publicPipeline(options: PublicPipelineOptions) {
  const { site } = options;
  // Route filter rules are retained in memory so cache hits never resolve a
  // route or query the database. Definitions/settings invalidate the rules.
  const filterRules = new Map<string, readonly Field[]>();
  // The visitor's values of the dimensions, for the render of this request (ADR 0042).
  const requestValues = new AsyncLocalStorage<VisitorValues>();
  // The dimensions each path's last render read, so a lookup adds their values to its key.
  const dimensionsOf = new Map<string, readonly string[]>();
  let rulesEpoch = "";
  function fieldsForPath(path: string): readonly Field[] {
    const epoch = `${options.registry.revision()}:${options.cache?.clears() ?? 0}`;
    if (epoch !== rulesEpoch) {
      filterRules.clear();
      rulesEpoch = epoch;
    }
    return (
      filterRules.get(path) ??
      options.registry.collections
        .list()
        .find(({ collection }) => collection.archive && path === `/${collection.slug}`)?.collection
        .fields ??
      []
    );
  }
  const now = options.now ?? (() => new Date());
  const base = options.baseUrl.replace(/\/+$/, "");
  const policy = publicContentSecurityPolicy({ mediaOrigin: options.mediaOrigin });

  function respond(c: Context, answer: Answer, visitor: Visitor, etag?: string): Response {
    const headers = new Headers({ ...PUBLIC_SECURITY_HEADERS, ...answer.headers });
    if (answer.html !== null) {
      // The sitemap, the feed and robots.txt bring their own.
      if (!headers.has("content-type")) headers.set("content-type", "text/html; charset=utf-8");
      // A page with islands brings its own, with the import map's hash.
      if (!headers.has("content-security-policy")) headers.set("content-security-policy", policy);
    }
    if (answer.status >= 400) headers.set("cache-control", "no-store");
    else if (answer.status === 200 && answer.html !== null) {
      if (visitor === "session") {
        headers.set("cache-control", "private, no-store");
      } else {
        // A member's page is theirs: only their browser keeps it (ADR 0042).
        if (visitor === "member") headers.set("vary", "Cookie");
        // Browsers and proxies keep it, and ask again each time (ADR 0028).
        const tag = etag ?? etagOf(answer.html);
        headers.set(
          "cache-control",
          visitor === "member"
            ? "private, max-age=0, must-revalidate"
            : "public, max-age=0, must-revalidate",
        );
        headers.set("etag", tag);
        if (matches(c.req.header("if-none-match"), tag)) {
          return new Response(null, { status: 304, headers: notModified(headers) });
        }
      }
    }
    const body = c.req.method === "HEAD" ? null : answer.html;
    return new Response(body, { status: answer.status, headers });
  }

  /** A 301 to a path of the site, with the query string kept. */
  const moved = (path: string, search: string): Answer => ({
    status: 301,
    html: null,
    headers: { location: `${base}${path}${search}` },
  });

  async function corePage(status: number, title: string, message: string): Promise<Answer> {
    return { status, html: renderCorePage({ lang: await site.locale(), title, message }) };
  }

  /** The 500 of the core: the error goes to the log, trimmed to System; never to the visitor. */
  async function failure(path: string, template: string, error: unknown): Promise<Answer> {
    options.logger.error(`The template "${template}" failed on ${path}`, error);
    options.renderErrors.record({ path, template, error, at: now() });
    const own = await themeErrorPage(500);
    if (own !== null) return own;
    return corePage(500, "Something went wrong", "This page could not be shown. Try again later.");
  }

  /**
   * A Liquid theme's `templates/500.liquid` (ADR 0058): the site and the
   * status only, never cached; `null` without one or when it fails too.
   */
  async function themeErrorPage(status: number): Promise<Answer | null> {
    const theme = options.theme();
    if (theme?.liquid == null) return null;
    try {
      const site = await siteNow();
      const timeZone = String((await options.settings.value("site.timeZone")) ?? "UTC");
      const body = renderLiquidError(
        theme.liquid,
        { ...site, name: site.name ?? new URL(site.url).host, timeZone },
        status,
        liquidContext(theme, site.locale, timeZone),
      );
      if (body === null) return null;
      const filesFor = await options.assets.forPage();
      const { html } = renderPage({
        lang: site.locale,
        title: "Something went wrong",
        noindex: true,
        assets: (used) => filesFor(used),
        body,
      });
      return { status, html, headers: { "cache-control": "no-store" } };
    } catch {
      return null;
    }
  }

  /** An entry's label: the value of its slug source, or `null`. */
  function labelOf(entry: EntryResponse): string | null {
    const registered = options.registry.collections.get(entry.collection);
    const source = registered === undefined ? null : resolveSlugSource(registered.collection);
    const value = source === null ? undefined : entry.values[source];
    return typeof value === "string" && value.trim() !== "" ? value : null;
  }

  /** The `<title>`: the entry's, term's or posts page's label, then the site's name. */
  function titleOf(page: PublicPage): string {
    if (page.target.kind === "front-page" && page.site.tagline !== null) {
      return `${page.site.name ?? new URL(page.site.url).host} — ${page.site.tagline}`;
    }
    let label: string | null = page.term?.name ?? page.listing?.label ?? null;
    if (page.entry !== undefined) label = labelOf(page.entry);
    const name = page.site.name ?? new URL(page.site.url).host;
    return label === null ? name : `${label} · ${name}`;
  }

  /** An entry's summary and image (ADR 0046), from its public values and the page's media. */
  function previewOf(
    entry: EntryResponse,
    media: (id: string) => PublicMedia | undefined = () => undefined,
  ): EntryPreview {
    const collection = options.registry.collections.get(entry.collection)?.collection;
    return entryPreview(collection, entry.values, media);
  }

  /** The page's own label: the entry's title, the term's name or the listing's label. */
  function labelOfPage(page: PublicPage): string | null {
    if (page.target.kind === "front-page") return null;
    if (page.entry !== undefined) return labelOf(page.entry);
    return page.term?.name ?? page.listing?.label ?? null;
  }

  /**
   * What the core writes in the head for search engines (ADR 0027): the
   * canonical URL and the index's feed. The description, Open Graph and the
   * image are the seo plugin's (ADR 0048).
   */
  function seoOf(path: string, read: number | null, name: string): SeoHead {
    // Only the path and the listing's page: never another parameter, never the request's host.
    const canonical = `${base}${path}${read !== null && read > 1 ? `?page=${read}` : ""}`;
    // `/feed.xml` serves the index: without one, no feed and no link to it.
    const index = site.indexCollection();
    return { canonical, feed: index === null ? null : { url: `${base}${FEED_PATH}`, title: name } };
  }

  async function render(
    path: string,
    page: PublicPage,
    status: number,
    request: PageRequest | null = null,
    preview?: PreviewRender,
  ): Promise<Answer> {
    const theme = options.theme();
    if (theme === null) return unavailable();
    const { liquid } = theme;
    const selected = selectTemplate(page.target, liquid.templates);
    if (selected === null) return failure(path, "index", new Error("The theme has no index"));
    const name =
      selected.template.kind === "named"
        ? `${selected.template.collection}/${selected.template.name}`
        : selected.template.name;
    // A Liquid theme's template, by its file's path (ADR 0058).
    const liquidPath = `templates/${name}`;
    const liquidLayout = liquid.engine.has("layout");
    try {
      // `?page` belongs to the route's listing; elsewhere, to a paginated query.
      const listing = page.listing !== undefined;
      const context = (number: number): QueryContext => ({
        path,
        target: page.target,
        entry: page.entry,
        term: page.term,
        page: listing ? (page.listing?.page ?? 1) : number,
        filters: page.listing?.filters ?? {},
      });
      const queriesAt = (number: number) => ({
        template: queriesFor(liquid.queries(liquidPath), context(number)),
        layout: liquidLayout ? queriesFor(liquid.queries("layout"), context(number)) : {},
      });
      let queries = queriesAt(1);
      const paginated = paginatedIn(queries.template) || paginatedIn(queries.layout);
      let owned: number | null = null;
      if (paginated && listing) {
        options.pageNotices.record({
          code: "paginate_ignored",
          subject: name,
          message: `The template "${name}" has a paginated query on a listing route, whose listing owns ?page: it shows its first page`,
          path,
        });
      } else if (paginated && request !== null) {
        if (request.raw === "1") {
          return moved(path, request.rest.size === 0 ? "" : `?${request.rest}`);
        }
        if (request.raw !== null && !PAGE.test(request.raw)) return notFoundPage(page, path);
        owned = request.raw === null ? 1 : Number(request.raw);
        if (owned !== 1) queries = queriesAt(owned);
      }
      const about: PluginHeadPage = {
        path,
        url: `${base}${path}`,
        locale: page.site.locale,
        kind: page.target.kind,
        entry:
          page.entry === undefined
            ? null
            : { id: page.entry.id, collection: page.entry.collection, slug: page.entry.slug },
        term:
          page.term === undefined
            ? null
            : { id: page.term.id, taxonomy: page.term.taxonomy, slug: page.term.slug },
      };
      // The dimensions the render reads: the page is cached once per value of each.
      const values = requestValues.getStore() ?? options.dimensions?.anonymous() ?? NO_VALUES;
      const asked = new Set<string>();
      const visitorOf = (dimension: string): string | null => {
        const value = values.values.get(dimension);
        if (value === undefined) return null;
        asked.add(dimension);
        return value;
      };
      // The route's entry with its relations expanded, and its blocks' loads, beside the queries.
      // Only the locations the template and the layout read: a menu's change empties those pages.
      const menuQueries: Queries = Object.fromEntries(
        liquid.menus(liquidPath).map((location) => [location, { kind: "menu", location } as const]),
      );
      // The page's entry, for a query's `related` filter "to": "page".
      const shown =
        page.entry === undefined ? null : { id: page.entry.id, collection: page.entry.collection };
      // What costs queries only when the template, the layout or their parts read it.
      const loadsOnRead = liquid.reads(liquidPath);
      const [own, outer, routed, menus, near, listingOf] = await Promise.all([
        options.data.run(queries.template, { where: "template", page: owned, entry: shown }),
        options.data.run(queries.layout, { where: "layout", page: owned, entry: shown }),
        page.entry === undefined ? null : options.data.expandRoute(page.entry),
        options.data.run(menuQueries, { where: "layout", page: null }),
        // A preview shows a draft: it has no place among the published ones.
        loadsOnRead.neighbors && page.entry !== undefined && preview === undefined
          ? options.data.neighbors(page.entry)
          : null,
        loadsOnRead.listingUrl && page.entry !== undefined
          ? site.listingUrl(page.entry.collection)
          : null,
      ]);
      // The terms of every entry the page lists: the listing's, the `entries` queries'
      // and the neighbors', in one query for them all.
      const neighbors = [near?.previous ?? null, near?.next ?? null];
      const queried = [
        ...entryListsOf(own.data, queries.template),
        ...entryListsOf(outer.data, queries.layout),
      ];
      const termed = loadsOnRead.terms
        ? await options.data.withTerms([
            ...(page.listing?.items ?? []),
            ...neighbors.filter((one) => one !== null),
            ...queried.flatMap((list) => list.items),
          ])
        : null;
      if (termed !== null) {
        let from =
          (page.listing?.items.length ?? 0) + neighbors.filter((one) => one !== null).length;
        for (const list of queried) {
          list.replace(termed.items.slice(from, from + list.items.length));
          from += list.items.length;
        }
      }
      // Every rich text the page renders, wherever it comes from, loads its blocks' data:
      // after the queries, which bring the singletons and entries (ADR 0036, amended).
      const wholeEntry = (entry: { id: string; values: unknown }): LoadDocument => ({
        source: `entry:${entry.id}`,
        field: "*",
        document: entry.values,
      });
      const loads = await loadBlocks({
        loaders: options.blockLoaders?.() ?? new Map(),
        documents: [
          ...(page.entry === undefined ? [] : [wholeEntry(page.entry)]),
          ...(page.listing?.items ?? []).map(wholeEntry),
          ...own.documents,
          ...outer.documents.map((document) => ({ ...document, layout: true })),
        ],
        page: about,
        site: Object.freeze({
          ...page.site,
          mapLinkTemplate: page.site.mapLinkTemplate ?? DEFAULT_MAP_URL_TEMPLATE,
        }),
        visitor: visitorOf,
        warn: options.warn,
      });
      // `respond` made every entry, expanded ones included, in the public API's shape.
      const entry = routed === null ? undefined : (routed.entry as RouteEntry);
      const owner = own.paginated ?? outer.paginated;
      if (owned !== null && owner !== null && owned > owner.pages) return notFoundPage(page, path);
      for (const notice of [...own.notices, ...outer.notices]) {
        options.pageNotices.record({
          code: notice.code,
          subject: `${name}:${notice.query}`,
          message: notice.message,
          path,
        });
      }

      // The media of everything the page shows, in one query.
      const wanted = new Set([...own.media, ...outer.media]);
      // The site's logo, which a theme shows from its layout (ADR 0058, amended).
      if (page.site.logo !== null) wanted.add(page.site.logo);
      // The theme's settings; an image setting's file is resolved with the rest (ADR 0058).
      const themeSettings = await themeSettingValues(theme.name, theme.manifest, async (key) =>
        options.settings.registry.get(key) === undefined ? null : options.settings.value(key),
      );
      for (const setting of theme.manifest.settings) {
        const key = themeSettingKey(theme.name, setting.name);
        if (await options.settings.ignored(key)) {
          options.pageNotices.record({
            code: "theme_setting_ignored",
            subject: key,
            message: `${key}: its saved value no longer fits the theme's declaration; its default is shown`,
            path,
          });
        }
      }
      const imageSettings = theme.manifest.settings
        .filter((setting) => setting.type === "media")
        .map((setting) => setting.name);
      for (const name of imageSettings) {
        const id = themeSettings[name];
        if (typeof id === "string") wanted.add(id);
      }
      for (const shown of [
        ...(entry === undefined ? [] : [entry]),
        ...(page.listing?.items ?? []),
        ...neighbors.filter((one) => one !== null),
      ]) {
        for (const id of options.data.mediaOfEntry(shown)) wanted.add(id);
      }
      const resolved = await options.data.resolveMedia(wanted);
      const media = (id: string): PublicMedia | undefined => {
        const found = resolved.get(id);
        if (found === undefined) {
          options.pageNotices.record({
            code: "media_missing",
            subject: id,
            message: `The media item ${id} is gone or not public: the page shows it without it`,
            path,
          });
        }
        return found;
      };
      // A preview is not a visit: its unknown types are not counted, they show.
      const onUnknown = preview === undefined ? options.unknownTypes.forPath(path) : undefined;
      const unknownNode =
        preview === undefined
          ? undefined
          : (type: string) => unknownBlockNotice(preview.text, type);
      // Each entry the template shows, with its summary and image (ADR 0046).
      const found = (id: string) => resolved.get(id);
      // The route's entry shows its image: a missing one is a page notice, as with any media.
      const ownPreview = page.entry === undefined ? null : previewOf(page.entry, media);
      const listedCount = page.listing?.items.length ?? 0;
      const listed =
        page.listing === undefined
          ? undefined
          : {
              ...page.listing,
              items: page.listing.items.map(
                (item, i): ListedEntry => ({
                  ...item,
                  ...(termed?.items[i] !== undefined && {
                    assignedTerms: termed.items[i].assignedTerms,
                  }),
                  preview: previewOf(item, found),
                }),
              ),
            };
      // `page.previous` and `page.next`, with their terms when read; `nil` when not loaded.
      let termedAt = listedCount;
      const [previousEntry, nextEntry] = neighbors.map((one) => {
        if (one === null) return null;
        const terms = termed?.items[termedAt++]?.assignedTerms;
        const shown = one as EntryResponse;
        return {
          ...shown,
          ...(terms !== undefined && { assignedTerms: terms }),
          preview: previewOf(shown, found),
        };
      });
      const reading = await site.reading();
      const filesFor = await options.assets.forPage();
      let files: PageFiles | null = null;
      const siteName = page.site.name ?? new URL(page.site.url).host;
      const seo = seoOf(path, page.listing?.page ?? owned, siteName);
      const shownCollection =
        page.entry === undefined
          ? undefined
          : options.registry.collections.get(page.entry.collection)?.collection;
      const added = await options.head?.({
        ...about,
        url: seo.canonical,
        site: { name: siteName, tagline: page.site.tagline },
        label: labelOfPage(page),
        shown:
          page.entry === undefined || ownPreview === null
            ? null
            : {
                roles: {
                  index: shownCollection?.index === true,
                  frontPage: shownCollection?.frontPage === true,
                },
                preview: ownPreview,
                seo: entrySeo(shownCollection, page.entry.values, found),
              },
        termDescription: page.term?.description ?? null,
      });
      // A Liquid theme's data and sources (ADR 0058): the same entries, media and rich text.
      const timeZone = String((await options.settings.value("site.timeZone")) ?? "UTC");
      const liquidBody = () => {
        const renderContext = liquidContext(
          theme,
          page.site.locale,
          timeZone,
          preview === undefined ? undefined : { islandOff: preview.text.islandOff },
        );
        const nodes = liquidNodes(liquid, renderContext);
        const rendered = new Map<unknown, ReturnType<typeof liquidRichText>>();
        const sources: ThemeDataSources = {
          fields: (source) => {
            const shown =
              "collection" in source
                ? options.registry.collections.get(source.collection)?.collection
                : options.registry.singletons.get(source.slug)?.singleton;
            return shown === undefined ? { titleField: null, fields: [] } : publicFieldsOf(shown);
          },
          preview: (shown) => previewOf(shown, found),
          media: (id) => media(id) ?? null,
          // One render per document: `body`, `fields` and `field_list` show the same one.
          richText: (value) => {
            const known = rendered.get(value);
            if (known !== undefined) return known;
            const html = liquidRichText(value, {
              context: { media, onUnknown, unknownNode, blockData: loads.state },
              overrides: { nodes: { ...options.blockRenders?.() } },
              nodes,
            });
            if (typeof value === "object" && value !== null) rendered.set(value, html);
            return html;
          },
          mapLinkTemplate: page.site.mapLinkTemplate ?? DEFAULT_MAP_URL_TEMPLATE,
        };
        const pageUrl = (n: number) => {
          const search = new URLSearchParams();
          for (const [key, value] of Object.entries(page.listing?.filters ?? {})) {
            for (const item of Array.isArray(value) ? value : [value]) {
              search.append(key, String(item));
            }
          }
          if (n > 1) search.set("page", String(n));
          return search.size === 0 ? path : `${path}?${search}`;
        };
        const results = (run: { data: Record<string, unknown> }, set: Queries) =>
          liquidResults(set, run.data, sources, { path, pageUrl });
        const menuItems: Record<string, { label: string; url: string; children: [] }[]> = {};
        for (const location of Object.keys(menuQueries)) {
          const found = menus.data[location] as { items?: unknown } | null | undefined;
          menuItems[location] = Array.isArray(found?.items)
            ? (found.items as { label: string; url: string; children: [] }[])
            : [];
        }
        const data: ThemeDataInput = {
          site: {
            name: siteName,
            tagline: page.site.tagline,
            url: page.site.url,
            locale: page.site.locale,
            timeZone,
            logo: page.site.logo,
            social: page.site.social,
          },
          path,
          entry:
            entry === undefined || ownPreview === null
              ? undefined
              : {
                  ...entry,
                  preview: ownPreview,
                  previous: previousEntry ?? null,
                  next: nextEntry ?? null,
                  listingUrl: listingOf?.url ?? null,
                },
          isPost: shownCollection?.index === true,
          listing: listed,
          pageUrl,
          term:
            page.term === undefined
              ? undefined
              : {
                  name: page.term.name,
                  slug: page.term.slug,
                  taxonomy: page.term.taxonomy,
                  description: page.term.description,
                  url: path,
                },
          menus: menuItems,
          results: results(own, queries.template),
          settings: themeSettings,
          imageSettings,
        };
        return renderLiquidBody({
          theme: liquid,
          template: liquidPath,
          data,
          layoutResults: results(outer, queries.layout),
          sources,
          context: renderContext,
        });
      };
      // The template runs inside the render, so its islands and blocks are recorded.
      const { html, used } = renderPage({
        lang: page.site.locale,
        title: titleOf(page),
        noindex: reading["reading.discourageSearchEngines"],
        seo,
        icon: page.site.icon,
        head: added?.elements,
        preview:
          preview === undefined
            ? undefined
            : { bar: previewBar(preview.text), ...options.assets.preview },
        assets: (pageUse) => {
          files = filesFor(pageUse);
          return files;
        },
        body: liquidBody,
      });
      // Counted per template, island and prop, logged the first time only; never the
      // value that failed. A preview is not a visit: it shows its problems instead.
      for (const problem of preview === undefined ? used.problems : []) {
        const prop = problem.prop === undefined ? "" : `.${problem.prop}`;
        const first = options.pageNotices.record({
          code: problem.code,
          subject: `${name}:${problem.island}${prop}`,
          message: problem.message,
          path,
        });
        if (first) {
          options.warn?.(
            `The island "${problem.island}" of "${name}" on ${path} does not load${problem.prop === undefined ? "" : ` (prop ${problem.prop})`}: ${problem.message}; System counts the next times`,
          );
        }
      }
      // A block on its fallback, or a personal one in the layout: counted per block and place.
      for (const missed of preview === undefined ? loads.missed() : []) {
        options.pageNotices.record(blockNotice(missed, path));
      }
      const importMapHash = (files as PageFiles | null)?.importMapHash ?? null;
      const cspSources = (files as PageFiles | null)?.cspSources ?? null;
      const dimensions = [...asked].sort();
      // A page that varies by visitor: no shared cache keeps the anonymous variant for a member.
      const varies = dimensions.length > 0 ? { vary: "Cookie" } : undefined;
      // The page's own policy, stored with it in the cache: with islands, the import map's
      // hash; with plugin blocks that need them, their origins (ADR 0049).
      const pageHeaders =
        importMapHash === null && cspSources === null && preview === undefined
          ? varies
          : {
              ...varies,
              "content-security-policy": publicContentSecurityPolicy({
                mediaOrigin: options.mediaOrigin,
                importMapHash: importMapHash ?? undefined,
                selfScripts: preview !== undefined,
                blockSources: cspSources ?? undefined,
              }),
            };
      // Never stored, never indexed: it shows what is not published.
      if (preview !== undefined) {
        return {
          status,
          html,
          headers: {
            ...pageHeaders,
            "cache-control": "private, no-store",
            "x-robots-tag": "noindex",
          },
        };
      }
      const tags = new Set([
        ...own.tags,
        ...outer.tags,
        ...menus.tags,
        ...(routed?.tags ?? []),
        ...routeTags(page),
        ...(added?.tags ?? []),
        ...loads.tags,
        ...(near?.tags ?? []),
        ...(listingOf?.tags ?? []),
        ...(termed?.tags ?? []),
        "settings",
      ]);
      for (const id of resolved.keys()) tags.add(`media:${id}`);
      if (status !== 200) return { status, html, ...(pageHeaders && { headers: pageHeaders }) };
      const read = page.listing?.page ?? owned;
      const sorted = [...tags].sort();
      options.onRendered?.({
        key: pageCacheKey(page.site.locale, path, read, page.listing?.filters),
        tags: sorted,
      });
      // `page` belongs to the listing or to a paginated query; nothing else is read.
      const reads = [
        ...(page.listing !== undefined || owned !== null ? ["page"] : []),
        ...filterParameterNames(fieldsForPath(path)),
      ];
      return {
        status,
        html,
        ...(pageHeaders && { headers: pageHeaders }),
        // A block's load failed, was private, or did not run, or a dimension it read failed:
        // this render is this visit's only.
        ...(loads.cacheable() &&
          !(values.failed && dimensions.length > 0) && {
            cacheable: { tags: sorted, reads, dimensions },
          }),
      };
    } catch (error) {
      return failure(path, name, error);
    }
  }

  /**
   * The tags of the route's own data. A listing carries the collections it
   * lists, so publishing an entry that is not on it yet changes it too: a
   * term's page, every collection classified by its taxonomy; an archive,
   * its collection; the posts' index, posts. Even when empty.
   */
  function routeTags(page: PublicPage): string[] {
    const tags: string[] = [...(page.ownTags ?? [])];
    if (page.entry !== undefined) tags.push(`entry:${page.entry.id}`);
    // Its author's name shows: renaming them changes the page (ADR 0028).
    for (const shown of [page.entry, ...(page.listing?.items ?? [])]) {
      if (shown?.author != null) tags.push(`user:${shown.author.id}`);
    }
    if (page.term !== undefined) {
      const { id, taxonomy } = page.term;
      tags.push(`term:${id}`);
      for (const { collection } of options.registry.collections.list()) {
        if (collection.supports.taxonomies.includes(taxonomy)) {
          tags.push(`collection:${collection.slug}`);
        }
      }
    }
    for (const field of page.listing?.filterFields ?? [])
      if (field.filterable === true && field.type === "term")
        tags.push(`taxonomy:${field.taxonomy}`);
    const target = page.target;
    if (target.kind === "archive") tags.push(`collection:${target.collection}`);
    if (
      target.kind === "index-page" ||
      (target.kind === "front-page" && target.shows === "index")
    ) {
      const index = site.indexCollection();
      if (index !== null) tags.push(`collection:${index}`);
    }
    return tags;
  }

  /** The theme's 404 for a page past the last one of its paginated query. */
  function notFoundPage(page: PublicPage, path: string): Promise<Answer> {
    return render(path, { site: page.site, path, target: { kind: "not-found" } }, 404);
  }

  /** Not even the base theme loads (a bug of the release): the core's 503, never cached. */
  async function unavailable(): Promise<Answer> {
    const hint = options.unavailableHint?.() ?? null;
    const page = await corePage(
      503,
      "Site unavailable",
      `This site cannot be shown right now. Try again later.${hint === null ? "" : ` ${hint}`}`,
    );
    return { ...page, headers: { "retry-after": RETRY_AFTER } };
  }

  async function listing(
    source: ListingSource,
    page: number,
    given?: string | null,
    filters: FilterParams = {},
  ): Promise<Listing | null> {
    const found = await site.listing(source, page, filters);
    if (found === null) return null;
    const items: ListedEntry[] = [];
    for (const entry of found.items) {
      const shown = await options.respond(entry);
      // The image waits for the page's media, resolved in one query before the render.
      items.push({ ...shown, preview: previewOf(shown) });
    }
    const label =
      given !== undefined
        ? given
        : source.kind === "archive"
          ? (options.registry.collections.get(source.collection)?.collection.labels.plural ?? null)
          : source.kind === "term"
            ? (options.registry.taxonomies.get(source.taxonomy)?.taxonomy.labels.singular ?? null)
            : null;
    return { label, items, page, pages: found.pages, total: found.total };
  }

  const isListing = (target: PublicTarget) =>
    (target.kind === "front-page" && target.shows === "index") ||
    target.kind === "index-page" ||
    target.kind === "archive" ||
    target.kind === "term";

  /** What every collection and taxonomy with routes would change: the sitemap's tags. */
  function routedTags(): string[] {
    const tags = ["settings"];
    for (const { collection } of options.registry.collections.list()) {
      if (routePatternOf(collection) !== null) tags.push(`collection:${collection.slug}`);
    }
    for (const { taxonomy } of options.registry.taxonomies.list()) {
      if (taxonomy.routing) tags.push(`taxonomy:${taxonomy.slug}`);
    }
    return tags.sort();
  }

  /** `robots.txt`, the sitemap and the feed; `null` for any other path. */
  async function siteFile(path: string): Promise<Answer | null> {
    const reading = await site.reading();
    const text = (type: string, body: string, tags: readonly string[]): Answer => ({
      status: 200,
      html: body,
      headers: { "content-type": type },
      cacheable: { tags: [...tags].sort(), reads: [] },
    });
    if (path === ROBOTS_PATH) {
      return text(TEXT_TYPE, robotsTxt(base, reading["reading.discourageSearchEngines"]), [
        "settings",
      ]);
    }
    const part = SITEMAP_PART.exec(path);
    if (path === SITEMAP_PATH || part !== null) {
      const limit = options.sitemapMaxUrls ?? SITEMAP_MAX_URLS;
      const items = await site.sitemap();
      const parts: (typeof items)[] = [];
      for (let start = 0; start < items.length; start += limit) {
        parts.push(items.slice(start, start + limit));
      }
      const tags = routedTags();
      if (part === null) {
        return text(
          XML_TYPE,
          parts.length <= 1
            ? sitemapXml(base, items)
            : sitemapIndexXml(
                base,
                parts.map((urls) => ({
                  lastmod: urls.reduce<string | null>(
                    (newest, url) =>
                      url.lastmod !== null && (newest === null || url.lastmod > newest)
                        ? url.lastmod
                        : newest,
                    null,
                  ),
                })),
              ),
          tags,
        );
      }
      // The parts exist only while the sitemap is an index.
      const urls = parts.length > 1 ? parts[Number(part[1]) - 1] : undefined;
      return urls === undefined ? null : text(XML_TYPE, sitemapXml(base, urls), tags);
    }
    if (path === FEED_PATH) {
      // The feed of the site's index (ADR 0046): none without one.
      const index = site.indexCollection();
      if (index === null) return null;
      const name = await options.settings.value("siteName");
      const tagline = await options.settings.value("site.tagline");
      const locale = await site.locale();
      const siteName = typeof name === "string" ? name : new URL(base).host;
      const latest = await site.latestOfIndex(FEED_SIZE);
      const items: FeedItem[] = [];
      const tags = new Set([`collection:${index}`, "settings"]);
      for (const one of latest) {
        const entry = await options.respond(one);
        tags.add(`entry:${entry.id}`);
        if (entry.route === null) continue;
        items.push({
          id: entry.id,
          title: labelOf(entry) ?? entry.slug,
          link: `${base}${entry.route.path}`,
          publishedAt: entry.publishedAt,
          // The whole summary (ADR 0046), on one line.
          description: previewOf(entry).summary?.replace(/\s+/g, " ").trim() ?? null,
        });
      }
      return text(
        RSS_TYPE,
        rssXml({
          title: siteName,
          link: `${base}/`,
          description:
            typeof tagline === "string" && tagline.trim() !== ""
              ? tagline.trim()
              : defaultFeedDescription(locale, siteName),
          self: `${base}${FEED_PATH}`,
          language: locale,
          items,
        }),
        [...tags],
      );
    }
    return null;
  }

  /** What every template gets as `site`. */
  async function siteNow(): Promise<PageSite> {
    const name = await options.settings.value("siteName");
    const tagline = await options.settings.value("site.tagline");
    const logo = await options.settings.value("site.logo");
    const icon = await options.settings.value("site.icon");
    const social = await options.settings.value("site.social");
    return {
      logo: typeof logo === "string" ? logo : null,
      icon: typeof icon === "string" ? icon : null,
      social: Array.isArray(social) ? (social as SocialLink[]) : [],
      name: typeof name === "string" ? name : null,
      tagline: typeof tagline === "string" && tagline.trim() !== "" ? tagline.trim() : null,
      mapLinkTemplate: String(await options.settings.value("maps.urlTemplate")),
      url: base,
      locale: await site.locale(),
    };
  }

  /**
   * A saved entry with unsaved values (`entries.preview`), rendered at the
   * path it has or will have, with the core's bar (ADR 0027). `null` when
   * it has no public page. Never the cache.
   */
  async function preview(
    c: Context,
    entry: Entry,
    language: string | undefined,
  ): Promise<Response | null> {
    const route = await options.entries.routeOf(entry);
    if (route === null) return null;
    if (options.theme() === null) return respond(c, await unavailable(), "session");
    const siteData = await siteNow();
    const text = previewText(language ?? siteData.locale);
    const shown = await options.respond(entry);
    const reading = await site.reading();
    const front =
      options.registry.canBeFrontPage(entry.collection) &&
      reading["reading.frontPage"] === entry.id;
    const path = front ? "/" : route.path;
    const templates = options.registry.templatesOf(entry.collection);
    const target: TemplateTarget = front
      ? {
          kind: "front-page",
          shows: "page",
          collection: entry.collection,
          slug: shown.slug,
          template: shown.template,
          templates,
        }
      : {
          kind: "entry",
          collection: entry.collection,
          slug: shown.slug,
          template: shown.template,
          templates,
        };
    const answered = await render(path, { site: siteData, path, target, entry: shown }, 200, null, {
      text,
    });
    return respond(c, answered, "session");
  }

  async function answer(c: Context): Promise<Answer> {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      return { status: 405, html: null, headers: { allow: ALLOW } };
    }
    if (c.req.path.endsWith(".xml") || c.req.path === ROBOTS_PATH) {
      const file = await siteFile(c.req.path);
      if (file !== null) return file;
    }
    if (options.theme() === null) return unavailable();
    const url = new URL(c.req.url);
    const path = url.pathname;
    if (path !== "/" && path.endsWith("/")) {
      return moved(path.replace(/\/+$/, "") || "/", url.search);
    }
    const siteData = await siteNow();
    const notFound = () =>
      render(path, { site: siteData, path, target: { kind: "not-found" } }, 404);

    const target = await site.resolve(path);
    if (target.kind === "redirect") return moved(target.location, url.search);
    if (target.kind === "not-found") {
      // A path of content whose plugin is not running stays its own (ADR 0044).
      if (target.held === true) return notFound();
      // After the routes and the slug history. The destination is the rule's:
      // the request's query string never goes into it.
      const rule = options.redirect?.(path);
      // Never to content that is not served: a redirect to a page that is a 404.
      if (rule?.location.startsWith("/") === true) {
        const destination = await site.resolve(rule.location.split(/[?#]/)[0] ?? rule.location);
        if (destination.kind === "not-found" && destination.held === true) return notFound();
      }
      if (rule !== undefined && rule !== null) {
        const location = rule.location.startsWith("/") ? `${base}${rule.location}` : rule.location;
        return { status: rule.status, html: null, headers: { location } };
      }
      return notFound();
    }

    const collection =
      target.kind === "archive"
        ? target.collection
        : target.kind === "index-page" || (target.kind === "front-page" && target.shows === "index")
          ? site.indexCollection()
          : null;
    const filterFields =
      collection === null
        ? []
        : (options.registry.collections.get(collection)?.collection.fields ?? []);
    fieldsForPath(path);
    if (collection !== null) filterRules.set(path, filterFields);
    const activeFilters = parseFilters(filterFields, filterInput(url.searchParams)).params;

    // `page` belongs to listings; elsewhere, to a paginated query of the template, if any.
    const rest = new URLSearchParams(url.searchParams);
    rest.delete("page");
    const request: PageRequest = { raw: url.searchParams.get("page"), rest };
    let page = 1;
    if (isListing(target)) {
      const raw = url.searchParams.get("page");
      if (raw === "1") {
        url.searchParams.delete("page");
        return moved(path, url.searchParams.size === 0 ? "" : `?${url.searchParams}`);
      }
      if (raw !== null) {
        if (!PAGE.test(raw)) return notFound();
        page = Number(raw);
      }
    }

    const data = { site: siteData, path };
    switch (target.kind) {
      case "entry":
      case "front-page":
        if (target.kind === "entry" || target.shows === "page") {
          const collection = target.collection;
          const entry = await options.respond(
            await options.entries.get(collection, target.entryId, { actor: ANONYMOUS_ACTOR }),
          );
          const templates = options.registry.templatesOf(collection);
          const templateTarget: TemplateTarget =
            target.kind === "entry"
              ? { kind: "entry", collection, slug: entry.slug, template: entry.template, templates }
              : {
                  kind: "front-page",
                  shows: "page",
                  collection,
                  slug: entry.slug,
                  template: entry.template,
                  templates,
                };
          return render(path, { ...data, target: templateTarget, entry }, 200, request);
        }
        return listed(data, { kind: "front-page", shows: "index" }, { kind: "index" }, page);
      case "index-page": {
        // The posts page's own title heads the index: the editor chooses it.
        const postsPage = await options.respond(
          await options.entries.get(target.collection, target.entryId, { actor: ANONYMOUS_ACTOR }),
        );
        return listed(
          { ...data, ownTags: [`entry:${postsPage.id}`] },
          { kind: "index-page" },
          { kind: "index" },
          page,
          labelOf(postsPage),
        );
      }
      case "archive":
        return listed(
          data,
          { kind: "archive", collection: target.collection },
          { kind: "archive", collection: target.collection },
          page,
        );
      case "term": {
        const term = await options.terms.get(target.taxonomy, target.termId, {
          actor: ANONYMOUS_ACTOR,
        });
        return listed(
          { ...data, term },
          { kind: "term", taxonomy: target.taxonomy, slug: term.slug },
          { kind: "term", taxonomy: target.taxonomy, termId: target.termId },
          page,
        );
      }
    }

    async function listed(
      pageData: Omit<PublicPage, "target">,
      templateTarget: TemplateTarget,
      source: ListingSource,
      number: number,
      label?: string | null,
    ): Promise<Answer> {
      const items = await listing(source, number, label, activeFilters);
      const filterTerms: Record<string, { slug: string; name: string }[]> = {};
      for (const field of filterFields) {
        if (field.filterable !== true || field.type !== "term") continue;
        if (!options.registry.isServed("taxonomy", field.taxonomy)) continue;
        const terms = await options.terms.list(
          field.taxonomy,
          { limit: 100 },
          { actor: ANONYMOUS_ACTOR },
        );
        filterTerms[field.name] = terms.items.map(({ slug, name }) => ({ slug, name }));
      }
      if (items === null) return notFound();
      return render(
        path,
        {
          ...pageData,
          target: templateTarget,
          listing: {
            ...items,
            filters: activeFilters,
            filterFields: filterFields.map(publicField),
            filterTerms,
          },
        },
        200,
      );
    }
  }

  const { cache } = options;
  // The site's locale, read once per state of the cache: changing it empties the cache.
  let locale: { clears: number; value: Promise<string> } | null = null;
  const localeNow = (pages: PageCache): Promise<string> => {
    if (locale === null || locale.clears !== pages.clears()) {
      const value = site.locale();
      locale = { clears: pages.clears(), value };
      value.catch(() => {
        locale = null;
      });
    }
    return locale.value;
  };

  /** `/favicon.ico` and the other icon paths: never a page, never in the page cache. */
  async function serveIcon(c: Context, size: number): Promise<Response> {
    const found =
      options.icons === undefined || (c.req.method !== "GET" && c.req.method !== "HEAD")
        ? null
        : await options.icons.answer(size);
    if (found === null) {
      return new Response("Not found", {
        status: 404,
        headers: { ...PUBLIC_SECURITY_HEADERS, "cache-control": "no-store" },
      });
    }
    if (found.kind === "redirect") {
      return new Response(null, {
        status: 302,
        headers: {
          ...PUBLIC_SECURITY_HEADERS,
          location: found.location,
          "cache-control": "no-store",
        },
      });
    }
    // The pages link it with `?v=<media id>`: a new icon is a new URL.
    const versioned = c.req.query("v") === found.version;
    return new Response(c.req.method === "HEAD" ? null : new Blob([new Uint8Array(found.bytes)]), {
      status: 200,
      headers: {
        ...PUBLIC_SECURITY_HEADERS,
        "content-type": "image/png",
        "content-length": String(found.bytes.byteLength),
        "cache-control": versioned ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      },
    });
  }

  const serve = async (c: Context): Promise<Response> => {
    const size = (SITE_ICON_PATHS as Readonly<Record<string, number>>)[c.req.path];
    if (size !== undefined) return serveIcon(c, size);
    const who: PublicVisitor = (await options.visitor?.(c.req.raw.headers)) ?? {
      kind: "anonymous",
    };
    const values =
      options.dimensions === undefined
        ? NO_VALUES
        : await options.dimensions.valuesFor(who.kind === "anonymous" ? null : who.user);
    return requestValues.run(values, () => serveAs(c, who, values));
  };

  const serveAs = async (
    c: Context,
    who: PublicVisitor,
    values: VisitorValues,
  ): Promise<Response> => {
    // A renewed session cookie goes to this visitor only: never from or into the cache.
    if (who.setCookies !== undefined && who.setCookies.length > 0) {
      const answered = await answer(c);
      const response = respond(c, answered, "session");
      for (const cookie of who.setCookies) response.headers.append("set-cookie", cookie);
      return response;
    }
    const visitor: Visitor =
      who.kind === "editor" ? "session" : who.kind === "member" ? "member" : "anonymous";
    const method = c.req.method;
    if (
      cache === undefined ||
      !cache.enabled ||
      visitor === "session" ||
      (method !== "GET" && method !== "HEAD") ||
      options.theme() === null
    ) {
      return respond(c, await answer(c), visitor);
    }
    // Looked up before anything reads the database (ADR 0028).
    const url = new URL(c.req.url);
    const path = `${await localeNow(cache)} ${url.pathname}`;
    // The values of the dimensions this path's last render read; a page read none.
    const base = `${path}${dimensionSuffix(dimensionsOf.get(url.pathname) ?? [], values.values)}`;
    const params = readableParams(url.searchParams, fieldsForPath(url.pathname));
    const hit = cache.lookup(base, params);
    if (hit !== undefined) {
      return respond(
        c,
        { status: 200, html: hit.html, headers: { ...hit.headers } },
        visitor,
        hit.etag,
      );
    }
    // Every value, so visitors of different variants never share a render.
    const all = `${path}${dimensionSuffix([...values.values.keys()].sort(), values.values)}`;
    const requestKey = filterRules.has(url.pathname) ? keyWith(all, params) : `${all}${url.search}`;
    const result = await cache.render<Rendered>(requestKey, async () => {
      const answered = await answer(c);
      const { cacheable } = answered;
      // A page that sets a cookie belongs to one visitor: it is never kept.
      const setsCookie = Object.keys(answered.headers ?? {}).some(
        (name) => name.toLowerCase() === "set-cookie",
      );
      if (
        answered.status !== 200 ||
        answered.html === null ||
        cacheable === undefined ||
        setsCookie
      ) {
        return { result: { answered } };
      }
      const dimensions = cacheable.dimensions ?? [];
      dimensionsOf.delete(url.pathname);
      dimensionsOf.set(url.pathname, dimensions);
      while (dimensionsOf.size > DIMENSION_PATHS_MAX) {
        const oldest = dimensionsOf.keys().next().value;
        if (oldest === undefined) break;
        dimensionsOf.delete(oldest);
      }
      const etag = etagOf(answered.html);
      const page: CachedPage = {
        html: answered.html,
        headers: { ...answered.headers },
        etag,
        reads: cacheable.reads,
      };
      return {
        result: { answered, etag },
        store: {
          key: keyWith(
            `${path}${dimensionSuffix(dimensions, values.values)}`,
            readableParams(url.searchParams, fieldsForPath(url.pathname)),
            cacheable.reads,
          ),
          page,
          tags: cacheable.tags,
        },
      };
    });
    return respond(c, result.answered, visitor, result.etag);
  };

  return { serve, preview };
}

/** The public site: its pages, and the previews of entries (ADR 0027). */
export type PublicPipeline = ReturnType<typeof publicPipeline>;

/** How a response may be kept: by anyone, by the member's browser only, or not at all. */
type Visitor = "anonymous" | "member" | "session";

/** A render's answer, and its ETag when the cache may keep it. */
interface Rendered {
  answered: Answer;
  etag?: string | undefined;
}

/** Page and declared filter parameters, normalized before cache lookup. */
const READABLE = ["page"] as const;

function readableParams(
  search: URLSearchParams,
  fields: readonly Field[] = [],
): Map<string, string> {
  const params = new Map<string, string>();
  for (const name of READABLE) {
    const value = search.get(name);
    if (value !== null) params.set(name, value);
  }
  for (const [name, values] of Object.entries(parseFilters(fields, filterInput(search)).params))
    params.set(name, JSON.stringify(values));
  return params;
}

function filterInput(search: URLSearchParams): FilterParams {
  const input: FilterParams = {};
  for (const name of new Set(search.keys()))
    if (name.startsWith("filter.")) input[name] = search.getAll(name);
  return input;
}

function filterParameterNames(fields: readonly Field[]): string[] {
  return fields
    .filter((field) => field.filterable === true)
    .flatMap((field) => {
      const name = `filter.${field.name}`;
      return field.type === "number" || field.type === "date"
        ? [`${name}.min`, `${name}.max`]
        : field.type === "location"
          ? [`${name}.bbox`]
          : [name];
    });
}

/** Whether a `Cookie` header holds one of these exact names. */
/** A strong ETag from the body: the server sends it uncompressed (ADR 0028). */
function etagOf(html: string): string {
  return `"${createHash("sha256").update(html).digest("base64url")}"`;
}

/** `If-None-Match`: `*`, or a list of tags, weak ones compared by value (RFC 9110). */
function matches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((value) => value.trim().replace(/^W\//, "") === etag);
}

/** A 304 keeps the validators and the cache rules, and drops what describes a body. */
function notModified(headers: Headers): Headers {
  const kept = new Headers();
  for (const name of ["cache-control", "etag", "vary", "content-security-policy"]) {
    const value = headers.get(name);
    if (value !== null) kept.set(name, value);
  }
  return kept;
}

const BLOCK_REASONS: Record<BlockNotice["reason"], string> = {
  failed: "its load failed",
  timeout: "its load did not answer in time",
  limit: `the page has more blocks to load than it may (${BLOCK_LOAD_LIMITS.loads})`,
  missing: "its data was not loaded for where it is",
  private: "its load is personal: no page that shows the layout is stored in the cache",
};

/** System's notice of a block (ADR 0036, amended): no value, only the block and its place. */
function blockNotice(
  notice: BlockNotice,
  path: string,
): { code: PageNoticeCode; subject: string; message: string; path: string } {
  const where =
    notice.source === null
      ? ""
      : ` in ${notice.source}${notice.field === "*" ? "" : ` (field ${notice.field})`}${notice.layout ? ", shown by the layout," : ""}`;
  const shows = notice.reason === "private" ? "keeps pages out of the cache" : "shows its fallback";
  return {
    code: notice.reason === "private" ? "block_private_layout" : "block_fallback",
    subject: `${notice.block}:${notice.reason}${notice.source === null ? "" : `:${notice.source}:${notice.field ?? ""}`}`,
    message: `The block "${notice.block}"${notice.plugin === null ? "" : ` of "${notice.plugin}"`}${where} ${shows}: ${BLOCK_REASONS[notice.reason]}`,
    path,
  };
}
