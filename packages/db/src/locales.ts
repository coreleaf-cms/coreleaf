import { executorFor, type Session } from "./session.ts";

/** How many entries each locale has, trashed ones included (ADR 0012). */
export async function entryLocaleCounts(session: Session): Promise<Record<string, number>> {
  const rows = await executorFor(session).all<{ locale: string; count: unknown }>(
    "SELECT locale, COUNT(*) AS count FROM cms_entries GROUP BY locale ORDER BY locale",
  );
  return Object.fromEntries(rows.map((row) => [row.locale, Number(row.count)]));
}

/**
 * Locales of what belongs to the site, not to an entry: archive and term
 * routes, and menus.
 */
export async function siteRouteLocales(session: Session): Promise<string[]> {
  const rows = await executorFor(session).all<{ locale: string }>(
    "SELECT locale FROM cms_routes WHERE kind <> 'entry' UNION SELECT locale FROM cms_menus ORDER BY locale",
  );
  return rows.map((row) => row.locale);
}

/**
 * Moves the entries of a locale to another one, with their routes, slug
 * history, the media used in rich text (singletons included) and the menus. Run it in a
 * transaction; the caller makes sure `to` has no content (ADR 0012). The rows
 * of each singleton move with its repository (`SingletonRepository.relabel`).
 */
export async function relabelLocale(session: Session, from: string, to: string): Promise<number> {
  const ex = executorFor(session);
  const entries = await ex.run("UPDATE cms_entries SET locale = ? WHERE locale = ?", [to, from]);
  await ex.run("UPDATE cms_routes SET locale = ? WHERE locale = ?", [to, from]);
  await ex.run("UPDATE cms_slug_history SET locale = ? WHERE locale = ?", [to, from]);
  await ex.run("UPDATE cms_content_media SET locale = ? WHERE locale = ?", [to, from]);
  await ex.run("UPDATE cms_menus SET locale = ? WHERE locale = ?", [to, from]);
  return entries;
}
