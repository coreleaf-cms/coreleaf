import {
  type Database,
  entryLocaleCounts,
  relabelLocale,
  type Session,
  sessionOf,
  siteRouteLocales,
  transaction,
  writeSetting,
} from "@coreleaf/db";
import { canonicalLocale } from "@coreleaf/schema";
import { ConflictError, MigrationError } from "./errors.ts";
import { DEFAULT_LOCALE_SETTING } from "./locales.ts";
import type { SchemaRegistry } from "./registry.ts";
import type { SettingEffect } from "./settings.ts";

/** What changing the site's language does to its content (ADR 0012). */
export interface SiteLocaleChange {
  /** The locale the content is in now. */
  from: string;
  to: string;
  /** Entries that move, trashed ones included. */
  entries: number;
  /** Singletons that move. */
  singletons: number;
}

/**
 * The effect of the setting `defaultLocale` while the site has one language
 * (ADR 0012): its content moves to the new locale with it, in one transaction,
 * with a dry run and confirmation. Content in more than one locale is refused
 * until multilingual content exists (phase 6). `registry` is read when used.
 */
export function siteLocaleEffect(
  database: Database,
  registry: () => SchemaRegistry,
): SettingEffect {
  async function plan(session: Session, value: unknown): Promise<SiteLocaleChange | null> {
    const to = typeof value === "string" ? canonicalLocale(value) : null;
    if (to === null) return null;
    const counts = new Map(Object.entries(await entryLocaleCounts(session)));
    const singletons = new Map<string, number>();
    for (const { repository } of registry().singletons.list()) {
      for (const locale of await repository.locales(session)) {
        singletons.set(locale, (singletons.get(locale) ?? 0) + 1);
      }
    }
    // Archive and term pages move with the content, even on a site without entries.
    const routes = await siteRouteLocales(session);
    const locales = [...new Set([...counts.keys(), ...singletons.keys(), ...routes])].sort();
    if (locales.length > 1) {
      throw new ConflictError(
        `The content is in more than one language (${locales.join(", ")}); changing the site's language has to wait for multilingual content`,
      );
    }
    const [from] = locales;
    if (from === undefined || from === to) return null;
    return { from, to, entries: counts.get(from) ?? 0, singletons: singletons.get(from) ?? 0 };
  }

  return {
    async preview(value) {
      const change = await plan(sessionOf(database), value);
      return change === null ? null : { destructive: true, details: { locale: change } };
    },

    async apply(value, { confirm }) {
      await transaction(database, async (tx) => {
        const change = await plan(tx, value);
        if (change === null) return;
        if (!confirm) {
          throw new MigrationError(
            `Changing the site's language moves ${change.entries} entries and ${change.singletons} singletons from "${change.from}" to "${change.to}" and needs confirmation`,
            "migration_needs_confirmation",
            { status: "needsConfirmation", locale: change },
          );
        }
        await relabelLocale(tx, change.from, change.to);
        for (const { repository } of registry().singletons.list()) {
          await repository.relabel(tx, change.from, change.to);
        }
        // With the content: they never disagree, whatever happens next.
        await writeSetting(tx, DEFAULT_LOCALE_SETTING, change.to);
      });
    },
  };
}
