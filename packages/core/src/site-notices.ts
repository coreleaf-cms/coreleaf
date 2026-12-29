import { readSetting, type Session, writeSetting } from "@coreleaf/db";
import { z } from "zod";

/**
 * Problems the CMS works around instead of refusing to start: a term left
 * without a page because its path is taken, a taxonomy whose slug is a
 * reserved prefix, a Reading combination of `cms.config.ts` that is not
 * applied. They are kept with the site, shown by the config status (and
 * Settings → System), and logged once when they appear, not at every boot.
 */
export const SiteNoticeSchema = z.strictObject({
  code: z.enum([
    "term_route_taken",
    "taxonomy_reserved_slug",
    "reading_not_applied",
    /** A theme listed in `cms.config.ts` that cannot be used (ADR 0026). */
    "theme_refused",
    /** The active theme cannot be used: the site uses the base theme. */
    "theme_fallback",
    /** No theme can be used, not even the base theme: the site answers 503. */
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
    /** A bundled plugin's new permissions, granted with the core's update (ADR 0045). */
    "bundled_permissions_granted",
    /** A plugin tried to send mail without a transport configured (ADR 0059). */
    "mail_unconfigured",
    /** A plugin sent its messages for the hour: the next ones were refused (ADR 0059). */
    "mail_limit_reached",
    /** A secret a restore without the key left out: someone writes it again (ADR 0060). */
    "secret_lost",
    /** A secret a plugin makes, made again after a restore without the key (ADR 0060). */
    "secret_regenerated",
    /** The last scheduled backup failed; it is tried again (ADR 0060). */
    "backup_failed",
    /** `backups` is set, but the site's database is Postgres: no backup is made (ADR 0060). */
    "backups_unavailable",
  ]),
  /** What it is about, e.g. `taxonomy:media` or `term:<id>`. */
  subject: z.string(),
  message: z.string(),
  /** How many, when the notice counts something: entries, for `plugin_blocks_hidden`. */
  count: z.number().int().min(0).optional(),
});
export type SiteNotice = z.infer<typeof SiteNoticeSchema>;

/** Not a setting: never exported nor imported. */
export const SITE_NOTICES_SETTING = "internal.siteNotices";

/** Notices by source (`taxonomy:<slug>`, `reading`), each replaced as a whole. */
const StoredNoticesSchema = z.record(z.string(), z.array(SiteNoticeSchema));

async function readStored(session: Session): Promise<Record<string, SiteNotice[]>> {
  const parsed = StoredNoticesSchema.safeParse(await readSetting(session, SITE_NOTICES_SETTING));
  return parsed.success ? parsed.data : {};
}

const keyOf = (notice: SiteNotice) => `${notice.code}\n${notice.subject}\n${notice.message}`;

/**
 * Replaces the notices of a source. Only those not recorded before are
 * logged, and nothing is written when they did not change.
 */
export async function recordSiteNotices(
  session: Session,
  source: string,
  notices: readonly SiteNotice[],
  log: (message: string) => void = () => {},
): Promise<void> {
  const stored = await readStored(session);
  const previous = stored[source] ?? [];
  const known = new Set(previous.map(keyOf));
  for (const notice of notices) if (!known.has(keyOf(notice))) log(notice.message);
  const next = [...notices].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
  if (JSON.stringify(next) === JSON.stringify(previous)) return;
  if (next.length === 0) delete stored[source];
  else stored[source] = next;
  await writeSetting(session, SITE_NOTICES_SETTING, stored);
}

/** Every notice, by source and then as recorded. */
export async function readSiteNotices(session: Session): Promise<SiteNotice[]> {
  const stored = await readStored(session);
  return Object.keys(stored)
    .sort()
    .flatMap((source) => stored[source] ?? []);
}

/** The sources recorded, to clear those that no longer exist. */
export async function siteNoticeSources(session: Session): Promise<string[]> {
  return Object.keys(await readStored(session));
}
