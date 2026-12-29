// The site's state for its administrators: its notices, its themes, what the
// render worked around, and the config's drift. Its own module, kept out of
// `api` (the admin's redesign, R-0): the admin loads it when a screen shows
// them, so its schemas are not in the admin's boot.
import { PAGE_NOTICE_CODES } from "@coreleaf/schema";
import { z } from "zod";
import { defineRoute, json } from "../route.ts";
import { SecretStatusSchema } from "./config.ts";
import { PageCacheStatusSchema } from "./system.ts";

/**
 * What the CMS works around instead of refusing to start or to serve, kept
 * until its cause goes away: a term without a page because its path is
 * taken, a taxonomy under a reserved prefix, a Reading combination of
 * `cms.config.ts` that is not applied, a theme refused or replaced by the
 * base theme, no theme at all. `message` is English and technical; show a
 * text translated from `code` with `subject` (ADR 0017).
 */
export const SiteNoticeSchema = z.strictObject({
  code: z.enum([
    "term_route_taken",
    "taxonomy_reserved_slug",
    "reading_not_applied",
    "theme_refused",
    "theme_fallback",
    "theme_unavailable",
    /** A query function of the active theme threw with a probe's route (ADR 0027). */
    "theme_query_failed",
    /** A query of the active theme names a definition the site does not have, or cannot run as asked. */
    "theme_query_reference",
    /** A plugin failed to load or to activate, and was left deactivated (ADR 0033). */
    "plugin_failed",
    /** Entries use blocks of a deactivated plugin: they are not shown (ADR 0036). */
    "plugin_blocks_hidden",
    /** Uploaded versions of a package that `cms.config.ts` also declares: the config wins (ADR 0044). */
    "package_upload_ignored",
    /** An update of a plugin failed: its previous version runs again (ADR 0044). */
    "plugin_update_failed",
    /** A plugin was updated without a restart: its previous module stays in memory (ADR 0044). */
    "restart_recommended",
    /** Two running plugins write the same keys in the head: the one activated last wins (ADR 0048). */
    "plugin_head_overlap",
    "front_page_missing",
    /** A plugin tried to send mail without a transport configured (ADR 0059). */
    "bundled_permissions_granted",
    "mail_unconfigured",
    /** A plugin sent its messages for the hour: the next ones were refused (ADR 0059). */
    "mail_limit_reached",
    "secret_lost",
    "secret_regenerated",
    "backup_failed",
    "backups_unavailable",
  ]),
  subject: z.string(),
  message: z.string(),
  /** How many, when the notice counts something: entries, for `plugin_blocks_hidden`. */
  count: z.number().int().min(0).optional(),
});

export type SiteNotice = z.infer<typeof SiteNoticeSchema>;

const ThemeProblemSchema = z.strictObject({ field: z.string(), message: z.string() });

/**
 * The state of the site for its administrators (phase 3 task 2, ADR 0026,
 * ADR 0027). The site notices are stored, and recomputed at boot; the
 * unknown types and the template errors live in memory since `since`, the
 * process's start, and are lost on a restart.
 */
export const SystemStatusResponseSchema = z.strictObject({
  /** When this process started: what lives in memory is counted from here. */
  since: z.iso.datetime(),
  /** `CMS_SAFE_MODE`: only the bundled plugins are loaded (ADR 0033). */
  safeMode: z.boolean(),
  notices: z.array(SiteNoticeSchema),
  theme: z.strictObject({
    /** The value of `theme.active`, even when the site fell back. */
    requested: z.string(),
    /** What the site renders with; `null` when not even the base theme loads. */
    active: z.strictObject({ name: z.string(), version: z.string(), base: z.boolean() }).nullable(),
    /** The active theme's version on disk is not the loaded one: ES modules are not unloaded. */
    restartRequired: z.boolean(),
    /** The base theme first, then those of `cms.config.ts`, with what stops one from being used. */
    available: z.array(
      z.strictObject({
        source: z.string(),
        name: z.string().nullable(),
        version: z.string().nullable(),
        base: z.boolean(),
        problem: ThemeProblemSchema.nullable(),
      }),
    ),
  }),
  /** Node and mark types rendered without a component, most frequent first. */
  unknownTypes: z.array(
    z.strictObject({
      kind: z.enum(["node", "mark"]),
      type: z.string(),
      count: z.number().int(),
      lastPath: z.string(),
    }),
  ),
  /**
   * What the public render worked around, most frequent first (ADR 0027):
   * media that is gone, a field that is not rich text, a query cut or sorted
   * another way, a paginated query on a listing route.
   */
  pageNotices: z.array(
    z.strictObject({
      code: z.enum(PAGE_NOTICE_CODES),
      subject: z.string(),
      message: z.string(),
      count: z.number().int(),
      lastPath: z.string(),
      lastAt: z.iso.datetime(),
    }),
  ),
  pageCache: PageCacheStatusSchema.nullable(),
  /** The last 50 templates that threw, newest first: trimmed to 300 characters, never a stack. */
  renderErrors: z.array(
    z.strictObject({
      path: z.string(),
      template: z.string(),
      message: z.string().max(300),
      at: z.iso.datetime(),
    }),
  ),
  /**
   * Public forms' submissions the honeypot or the antispam dropped, by
   * plugin and form, since the server started (ADR 0040).
   */
  formDrops: z.array(
    z.strictObject({
      plugin: z.string(),
      form: z.string(),
      honeypot: z.int().min(0),
      antispam: z.int().min(0),
      last: z.iso.datetime(),
    }),
  ),
  /**
   * The copy of the database made before the last core migrations ran
   * (ADR 0056), or null: SQLite only, the three most recent kept.
   */
  migrationCopy: z
    .strictObject({
      file: z.string(),
      at: z.iso.datetime(),
      from: z.string(),
      to: z.string(),
      migrations: z.array(z.string()),
    })
    .nullable(),
});

export type SystemStatusResponse = z.infer<typeof SystemStatusResponseSchema>;

export const ConfigStatusResponseSchema = z.strictObject({
  lastSync: z
    .strictObject({ action: z.enum(["export", "import"]), hash: z.string(), at: z.string() })
    .nullable(),
  currentHash: z.string(),
  /** The config in the database differs from the last export or import. */
  drift: z.boolean(),
  secrets: z.array(SecretStatusSchema),
  /**
   * What the CMS works around instead of refusing to start: a term without a
   * page because its path is taken, a taxonomy under a reserved prefix, a
   * Reading combination of `cms.config.ts` that is not applied.
   */
  notices: z.array(SiteNoticeSchema),
  /** Storage and image processing (ADR 0023). */
  media: z.strictObject({
    /** The configured storage: `local` or `s3:<id>`. */
    storage: z.string(),
    /** `unavailable` without `sharp`: images are stored without processing. */
    processing: z.enum(["available", "unavailable"]),
    /** Media held by another storage than the configured one: they answer 404. */
    otherStorages: z.array(z.strictObject({ storage: z.string(), count: z.number().int() })),
  }),
});

export type ConfigStatusResponse = z.infer<typeof ConfigStatusResponseSchema>;

export const systemStatus = defineRoute({
  method: "GET",
  path: "/api/system/status",
  summary: "Site notices, the themes, unknown types and template errors",
  response: json(SystemStatusResponseSchema),
});

export const configStatus = defineRoute({
  method: "GET",
  path: "/api/config/status",
  summary: "Drift between the database and the last export or import, and secret settings",
  response: json(ConfigStatusResponseSchema),
});

export const DismissLostSecretBodySchema = z.strictObject({
  /** The secret's setting key, as the notice's subject names it after `setting:`. */
  key: z.string().min(1).max(300),
});

export const dismissLostSecret = defineRoute({
  method: "POST",
  path: "/api/system/lost-secrets/dismiss",
  summary:
    "Dismiss the notice of a secret its plugin made again after a restore without the key (ADR 0060)",
  body: DismissLostSecretBodySchema,
  response: json(z.strictObject({ dismissed: z.literal(true) })),
});

/** Scheduled backups (ADR 0060), for Settings › Backups. */
export const BackupsStatusResponseSchema = z.discriminatedUnion("configured", [
  z.strictObject({
    configured: z.literal(false),
    /** `postgres`: `backups` is set, but a Postgres site is backed up with `pg_dump`. */
    problem: z.enum(["postgres"]).nullable(),
  }),
  z.strictObject({
    configured: z.literal(true),
    everyHours: z.number().int(),
    keep: z.number().int(),
    includeBucketMedia: z.boolean(),
    /** `s3:<id>, bucket <name>`. */
    storage: z.string(),
    running: z.boolean(),
    lastAttemptAt: z.string().nullable(),
    lastSuccessAt: z.string().nullable(),
    /** Why the last attempt failed; `null` after a success. */
    lastError: z.string().nullable(),
    /** The size of the last good backup. */
    lastBytes: z.number().int().nullable(),
    /** When the next one is due: soon after a failure. */
    nextAt: z.string(),
  }),
]);

export type BackupsStatusResponse = z.infer<typeof BackupsStatusResponseSchema>;

export const backupsStatus = defineRoute({
  method: "GET",
  path: "/api/system/backups",
  summary: "The scheduled backups: the last good one, the next, and why the last failed",
  response: json(BackupsStatusResponseSchema),
});

export const runBackup = defineRoute({
  method: "POST",
  path: "/api/system/backups/run",
  summary: "Make a scheduled backup now; 409 while one is running",
  response: json(z.strictObject({ started: z.literal(true) })),
});

/** The status routes, kept out of `api`: the site's and the config's. */
export const statusApi = {
  system: systemStatus,
  config: configStatus,
  dismissLostSecret,
  backups: backupsStatus,
  runBackup,
};
