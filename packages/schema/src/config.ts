import { z } from "zod";
import { CollectionSchema } from "./collection.ts";
import { MailConfigSchema } from "./mail.ts";
import type { SettingsConfigInput } from "./settings.ts";
import { SingletonSchema } from "./singleton.ts";
import { BackupStorageConfigSchema, StorageConfigSchema } from "./storage.ts";
import { TaxonomySchema } from "./taxonomy.ts";
import { PackageNameSchema } from "./theme.ts";

/** The pattern of pages: the slugs of their ancestors and their own. Not configurable. */
export const PAGES_ROUTE_PATTERN = "/:path";
/** The default permalink of posts, like WordPress's "Post name". */
export const DEFAULT_POSTS_ROUTE_PATTERN = "/:slug";

/**
 * Deprecated (ADR 0045): `false` turns off the bundled plugin
 * `@coreleaf/plugin-posts`, as `plugins: { disabled: [...] }` does.
 */
export const PostsConfigSchema = z.boolean({
  error: (issue) =>
    issue.input !== null && typeof issue.input === "object" && "routing" in issue.input
      ? 'posts: { routing } moved to the settings: use settings: { "plugin.@coreleaf/plugin-posts.permalink": "/blog/:slug" }'
      : "posts takes true or false",
});
export type PostsConfigInput = z.input<typeof PostsConfigSchema>;

/**
 * Types the media service recognizes by their first bytes (ADR 0015). SVG is
 * left out until it can be sanitized; video and audio come later.
 */
export const MEDIA_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
] as const;
export type MediaMimeType = (typeof MEDIA_MIME_TYPES)[number];

/**
 * The settings `cms.config.ts` sets, which the admin shows as locked. At run
 * time any key is accepted here and checked against the settings registry at
 * boot, which also knows the settings of plugins; `defineConfig` types the
 * built-in ones (`SettingsConfigInput`).
 */
export const SettingsConfigSchema = z.record(z.string(), z.unknown());

/**
 * Where media files are stored (ADR 0023). The limits are the settings
 * `media.*` (ADR 0025); the old key explains where they went.
 */
export const MediaConfigSchema = z.strictObject({
  storage: StorageConfigSchema.default({ driver: "local" }),
  limits: z
    .never({
      error:
        'media: { limits } moved to the settings: use settings: { "media.maxBytes": …, "media.allowedMimeTypes": […], "media.pdfDisposition": "inline" }',
    })
    .optional(),
});

/**
 * What `cms.config.ts` exports (ADR 0010, ADR 0016): the collections,
 * singletons and taxonomies defined in code, the built-in posts, the media
 * storage and the settings fixed in code.
 */
/** The page cache's default size: 64 MiB (ADR 0028). */
export const DEFAULT_PAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
/** The most it may be set to: 4 GiB, so a typo cannot ask for the whole machine. */
export const PAGE_CACHE_MAX_BYTES_LIMIT = 4 * 1024 * 1024 * 1024;

/**
 * Who may tell the server the client's address (ADR 0053), read from
 * `server.trustedProxies`: `"tunnel"` (Cloudflare Tunnel's `cloudflared`
 * on the same machine, connecting from loopback; the server then listens on
 * loopback only), or the site's own proxies as addresses or CIDRs, through
 * `X-Forwarded-For`. The modes are not mixed. Default: nobody.
 */
export const TrustedProxiesSchema = z.union([
  z.literal("tunnel"),
  z
    .array(z.union([z.cidrv4(), z.cidrv6(), z.ipv4(), z.ipv6()]), {
      error: 'server.trustedProxies takes "tunnel", or a list of addresses and CIDRs',
    })
    .min(1)
    .max(64),
]);

/** The host of an endpoint, already checked as an http(s) URL without credentials. */
const hostOf = (url: string) => (url.replace(/^https?:\/\//, "").split("/")[0] ?? "").toLowerCase();

export const CmsConfigSchema = z
  .strictObject({
    collections: z.array(CollectionSchema).default([]),
    singletons: z.array(SingletonSchema).default([]),
    taxonomies: z.array(TaxonomySchema).default([]),
    /**
     * Deprecated: `false` turns off the bundled plugin of posts, categories and
     * tags (their content is kept), like `plugins: { disabled: [...] }`.
     */
    posts: PostsConfigSchema.default(true),
    /** Where media files are stored. Default: local files. Read at boot, read-only in the admin. */
    media: MediaConfigSchema.default({ storage: { driver: "local" } }),
    /**
     * Site settings fixed in code: read-only in the admin, neither exported nor
     * imported. A secret setting takes only a `{ "$env": "NAME" }` reference,
     * never its value: this file goes to version control.
     */
    settings: SettingsConfigSchema.default({}),
    /**
     * Themes available besides the base theme (ADR 0026): package names,
     * resolved from the site's folder, or paths to a theme's folder. Which one
     * is active is the setting `theme.active`.
     */
    themes: z.array(z.string().trim().min(1).max(512)).max(32).default([]),
    /**
     * The theme a site uses until someone chooses one in Appearance (ADR
     * 0064): a theme's name, the base theme's or one listed in `themes`. It
     * changes only the default of `theme.active`, so the admin can still
     * change the theme; `settings: { "theme.active" }` fixes it instead. It
     * is never stored, nor exported.
     */
    defaultTheme: PackageNameSchema.optional(),
    /**
     * Plugins (ADR 0033, ADR 0044). `packages`: package names, resolved from
     * the site's folder, or paths to a plugin's folder, besides the bundled
     * plugins. `allowUploads`: whether admins may upload plugins and themes as
     * zips; `true` by default, as in WordPress. Production guides recommend
     * `false` (like `DISALLOW_FILE_MODS`).
     */
    plugins: z
      .strictObject({
        packages: z
          .array(z.string().trim().min(1).max(512))
          .max(64)
          .refine((list) => new Set(list).size === list.length, {
            message: "A plugin is listed twice",
          })
          .default([]),
        allowUploads: z.boolean().default(true),
        /**
         * Plugins turned off, by package name (ADR 0045): a bundled one too.
         * They stay installed with their content kept, and the admin cannot
         * activate them.
         */
        disabled: z
          .array(z.string().trim().min(1).max(214))
          .max(64)
          .refine((list) => new Set(list).size === list.length, {
            message: "A plugin is listed twice",
          })
          .default([]),
      })
      .default({ packages: [], allowUploads: true, disabled: [] }),
    /**
     * The page cache (ADR 0028): what it may hold in memory, in bytes, the keys
     * and the tag index included. `0` turns it off. Default: 64 MiB.
     */
    cache: z
      .strictObject({ maxBytes: z.int().min(0).max(PAGE_CACHE_MAX_BYTES_LIMIT) })
      .default({ maxBytes: DEFAULT_PAGE_CACHE_MAX_BYTES }),
    /** How the site sends mail (ADR 0059). Without it, nothing is sent. Read at boot, read-only in the admin. */
    mail: MailConfigSchema.optional(),
    /** How the server runs behind proxies (ADR 0053). */
    server: z.strictObject({ trustedProxies: TrustedProxiesSchema.optional() }).default({}),
    /**
     * Scheduled backups (ADR 0060): the server makes one every `everyHours`
     * and uploads it to a private bucket of their own, keeping the newest
     * `keep`. SQLite only. Without it, backups are made with `cms backup`.
     */
    backups: z
      .strictObject({
        storage: BackupStorageConfigSchema,
        everyHours: z.int().min(1).max(168).default(24),
        keep: z.int().min(1).max(365).default(7),
        /** Also copy the media bucket's files into each backup. */
        includeBucketMedia: z.boolean().default(false),
      })
      .optional(),
  })
  .superRefine((config, context) => {
    const backups = config.backups?.storage;
    const media = config.media.storage;
    if (backups === undefined || media.driver !== "s3") return;
    if (hostOf(backups.endpoint) === hostOf(media.endpoint) && backups.bucket === media.bucket) {
      context.addIssue({
        code: "custom",
        path: ["backups", "storage", "bucket"],
        message:
          "Backups need a private bucket of their own, with their own credentials: the media bucket is served to the public, and a backup holds users and form submissions",
      });
    }
  });

/** What `cms.config.ts` exports; `settings` is typed with the built-in settings. */
export type CmsConfigInput = Omit<z.input<typeof CmsConfigSchema>, "settings"> & {
  settings?: SettingsConfigInput;
};
export type CmsConfig = z.output<typeof CmsConfigSchema>;
