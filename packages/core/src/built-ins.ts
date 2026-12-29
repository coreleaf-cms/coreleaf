import { deleteSetting, readSetting, type Session, writeSetting } from "@coreleaf/db";
import { defineCollection, defineTaxonomy } from "@coreleaf/plugin-kit";
import {
  type CmsConfig,
  CmsConfigSchema,
  type CollectionInput,
  DEFAULT_POSTS_ROUTE_PATTERN,
  type MailConfig,
  PAGES_ROUTE_PATTERN,
  type SingletonInput,
  type StorageConfig,
  type TaxonomyInput,
} from "@coreleaf/schema";
import { ValidationError, type ValidationIssue } from "./errors.ts";

/**
 * The definitions the core gave pages, posts, categories and tags before
 * they were bundled plugins (ADR 0016, ADR 0045), kept as they were: a test
 * holds the bundled plugins' `plugin.json` to them, so their adoption from a
 * site of an earlier version changes nothing.
 */
export const pages = defineCollection({
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true, maxLength: 200 },
    { name: "body", label: "Body", type: "richText" },
    {
      name: "featuredImage",
      label: "Featured image",
      type: "media",
      accept: ["image/*"],
      admin: { placement: "sidebar" },
    },
    {
      name: "seo",
      label: "SEO",
      type: "group",
      fields: [
        { name: "title", label: "Title", type: "text", maxLength: 70 },
        { name: "description", label: "Description", type: "text", maxLength: 160 },
      ],
    },
  ],
  routing: { pattern: PAGES_ROUTE_PATTERN },
  supports: { revisions: true, drafts: true, hierarchical: true, taxonomies: [] },
  frontPage: true,
  templates: "page",
});

export const categories = defineTaxonomy({
  slug: "categories",
  labels: { singular: "Category", plural: "Categories" },
  hierarchical: true,
});

export const tags = defineTaxonomy({ slug: "tags", labels: { singular: "Tag", plural: "Tags" } });

/** Posts, with the permalink pattern of the site (default `/:slug`). */
export function posts(pattern: string = DEFAULT_POSTS_ROUTE_PATTERN) {
  return defineCollection({
    slug: "posts",
    labels: { singular: "Post", plural: "Posts" },
    fields: [
      { name: "title", label: "Title", type: "text", required: true, maxLength: 200 },
      {
        name: "excerpt",
        label: "Excerpt",
        type: "text",
        maxLength: 300,
        admin: { multiline: true },
      },
      {
        name: "featuredImage",
        label: "Featured image",
        type: "media",
        accept: ["image/*"],
        admin: { placement: "sidebar" },
      },
      { name: "body", label: "Body", type: "richText" },
    ],
    routing: { pattern },
    supports: { revisions: true, drafts: true, taxonomies: ["categories", "tags"] },
    index: true,
  });
}

/** The bundled plugins that took over the built-in definitions (ADR 0045). */
export const PAGES_PLUGIN = "@coreleaf/plugin-pages";
export const POSTS_PLUGIN = "@coreleaf/plugin-posts";

/** Bundled plugins the site cannot be without: pages hold the front page. */
export const REQUIRED_PLUGINS: readonly string[] = [PAGES_PLUGIN];

/** Which bundled plugin owns each slug the core used to define. */
const OWNERS: Readonly<Record<string, string>> = {
  pages: PAGES_PLUGIN,
  posts: POSTS_PLUGIN,
  categories: POSTS_PLUGIN,
  tags: POSTS_PLUGIN,
};

/**
 * Settings whose key changed, old to new: accepted under the old key in
 * `cms.config.ts`, an import and the database, with a notice (ADR 0047).
 */
export const RENAMED_SETTINGS: Readonly<Record<string, string>> = {
  "posts.permalink": `plugin.${POSTS_PLUGIN}.permalink`,
};

/** The definitions the registry receives, and what the site's config says about plugins. */
export interface ResolvedConfig {
  collections: CollectionInput[];
  singletons: SingletonInput[];
  taxonomies: TaxonomyInput[];
  /** The settings `cms.config.ts` sets; the settings registry checks and locks them. */
  settings: Readonly<Record<string, unknown>>;
  /** Where media files are stored (ADR 0023). Default: local files. */
  storage: StorageConfig;
  /** Themes available besides the base theme: package names or paths (ADR 0026). */
  themes: readonly string[];
  /** The theme used until one is chosen in Appearance (ADR 0064), or `null`. */
  defaultTheme: string | null;
  /**
   * Plugins besides the bundled ones, whether zips may be uploaded, and those
   * turned off (ADR 0033, ADR 0044, ADR 0045).
   */
  plugins: { packages: readonly string[]; allowUploads: boolean; disabled: readonly string[] };
  /** What the page cache may hold, in bytes; 0 turns it off (ADR 0028). */
  cacheMaxBytes: number;
  /** How the server runs behind proxies (ADR 0053). */
  server: CmsConfig["server"];
  /** How the site sends mail (ADR 0059); `null` without `mail`. */
  mail: MailConfig | null;
  /** Scheduled backups (ADR 0060); `null` without `backups`. */
  backups: NonNullable<CmsConfig["backups"]> | null;
  /** What the config says the old way: it still works, and the boot logs how to say it now. */
  warnings: string[];
}

/**
 * Validates the default export of `cms.config.ts`. The slugs of the bundled
 * plugins' content types are theirs, installed or not (ADR 0044): the config
 * cannot define them. `posts: false` and the setting `posts.permalink` are
 * read as what they became, with a warning.
 */
export function resolveConfig(raw: unknown): ResolvedConfig {
  if (typeof raw === "object" && raw !== null && "pages" in raw) {
    throw ValidationError.at(
      ["pages"],
      `Pages are declared by the bundled plugin ${PAGES_PLUGIN}, which the site always has; they cannot be configured`,
    );
  }
  const parsed = CmsConfigSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map(
        (issue): ValidationIssue => ({
          path: issue.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
          message: issue.message,
        }),
      ),
    );
  }
  const config: CmsConfig = parsed.data;
  const issues: ValidationIssue[] = [];
  const warnings: string[] = [];
  const owned = (plural: string, items: readonly { slug: string }[]) => {
    items.forEach((item, i) => {
      const owner = OWNERS[item.slug];
      if (owner !== undefined) {
        issues.push({
          path: [plural, i, "slug"],
          message: `"${item.slug}" is declared by the bundled plugin ${owner}: give yours another slug`,
        });
      }
    });
  };
  owned("collections", config.collections);
  owned("taxonomies", config.taxonomies);
  owned("singletons", config.singletons);
  const disabled = new Set(config.plugins.disabled);
  if (config.posts === false) {
    disabled.add(POSTS_PLUGIN);
    warnings.push(
      `posts: false is deprecated: use plugins: { disabled: ["${POSTS_PLUGIN}"] } in cms.config.ts`,
    );
  }
  config.plugins.disabled.forEach((name, i) => {
    if (REQUIRED_PLUGINS.includes(name)) {
      issues.push({
        path: ["plugins", "disabled", i],
        message: `${name} cannot be turned off: the site needs it`,
      });
    }
  });
  const settings: Record<string, unknown> = { ...config.settings };
  for (const [old, current] of Object.entries(RENAMED_SETTINGS)) {
    if (!(old in settings)) continue;
    if (current in settings) {
      issues.push({
        path: ["settings", old],
        message: `"${old}" is now "${current}", which is set too: keep only "${current}"`,
      });
      continue;
    }
    settings[current] = settings[old];
    delete settings[old];
    warnings.push(`The setting "${old}" is deprecated: use "${current}" in cms.config.ts`);
  }
  if (issues.length > 0) throw new ValidationError(issues);
  return {
    collections: config.collections,
    singletons: config.singletons,
    taxonomies: config.taxonomies,
    settings,
    storage: config.media.storage,
    themes: config.themes,
    defaultTheme: config.defaultTheme ?? null,
    plugins: {
      packages: config.plugins.packages,
      allowUploads: config.plugins.allowUploads,
      disabled: [...disabled],
    },
    cacheMaxBytes: config.cache.maxBytes,
    server: config.server,
    mail: config.mail ?? null,
    backups: config.backups ?? null,
    warnings,
  };
}

/**
 * Stored settings under a key that changed move to the new key (ADR 0047),
 * unless it already has a value: at every boot, before the settings are
 * read, so a site upgraded keeps what its admin chose.
 */
export async function moveRenamedSettings(session: Session): Promise<string[]> {
  const moved: string[] = [];
  for (const [old, current] of Object.entries(RENAMED_SETTINGS)) {
    const value = await readSetting(session, old);
    if (value === undefined) continue;
    if ((await readSetting(session, current)) === undefined) {
      await writeSetting(session, current, value);
      moved.push(`"${old}" → "${current}"`);
    }
    await deleteSetting(session, old);
  }
  return moved;
}

/** Collections that share a URL pattern: not an error, the routes table resolves collisions. */
export function sharedRoutePatterns(
  collections: readonly { slug: string; pattern: string | null }[],
): { pattern: string; collections: string[] }[] {
  const byPattern = new Map<string, string[]>();
  for (const { slug, pattern } of collections) {
    if (pattern === null) continue;
    byPattern.set(pattern, [...(byPattern.get(pattern) ?? []), slug]);
  }
  return [...byPattern]
    .filter(([, slugs]) => slugs.length > 1)
    .map(([pattern, slugs]) => ({ pattern, collections: slugs }));
}
