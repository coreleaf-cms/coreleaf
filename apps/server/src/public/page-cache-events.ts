// What each change does to the page cache (ADR 0028): drop the pages with
// some tags, empty the whole cache, or nothing. Every hook, change event and
// setting has a classification here; a test fails when one has none.
import type { ChangeEventMap, ChangeEventName, HookName } from "@coreleaf/core";
import { THEME_SETTING_PREFIX, THEME_TOKENS_SETTING_PREFIX } from "@coreleaf/schema";

export type PageEffect = "tagged" | "clear" | "none";

/**
 * Plugin hooks never invalidate: they can be switched off by the circuit
 * breaker (ADR 0008). The entry operations they follow emit
 * `entries:changed`, which does.
 */
export const HOOK_PAGE_EFFECTS: Readonly<Record<HookName, { effect: PageEffect; by: string }>> = {
  "entry:beforeCreate": { effect: "none", by: "runs before the write" },
  "entry:afterCreate": { effect: "tagged", by: "entries:changed" },
  "entry:beforeUpdate": { effect: "none", by: "runs before the write" },
  "entry:afterUpdate": { effect: "tagged", by: "entries:changed" },
  "entry:beforeTrash": { effect: "none", by: "runs before the write" },
  "entry:afterTrash": { effect: "tagged", by: "entries:changed" },
  "entry:beforeRestore": { effect: "none", by: "runs before the write" },
  "entry:afterRestore": { effect: "tagged", by: "entries:changed" },
  "entry:beforeDelete": { effect: "none", by: "runs before the write" },
  "entry:afterDelete": { effect: "tagged", by: "entries:changed" },
  "entry:statusChange": { effect: "tagged", by: "entries:changed" },
};

/** Each change event's effect; `settings:changed` depends on its keys. */
export const EVENT_PAGE_EFFECTS: Readonly<Record<ChangeEventName, PageEffect | "by key">> = {
  "entries:changed": "tagged",
  "term:changed": "tagged",
  "singleton:changed": "tagged",
  "menus:changed": "tagged",
  "media:changed": "tagged",
  "user:changed": "tagged",
  "settings:changed": "by key",
  "definitions:changed": "clear",
};

/**
 * The settings by what they change on pages. Every page shows the site's
 * name and language, the Reading rules decide what `/` and the listings
 * show, `noindex` goes in every `<head>`, and the
 * theme and its tokens draw everything. Media limits and secrets show nowhere.
 */
export const SETTING_PAGE_EFFECTS: Readonly<Record<string, "clear" | "none">> = {
  siteName: "clear",
  "site.tagline": "clear",
  "site.timeZone": "clear",
  "site.logo": "clear",
  "site.icon": "clear",
  "site.social": "clear",
  defaultLocale: "clear",
  enabledLocales: "clear",
  "reading.frontPage": "clear",
  "reading.postsPage": "clear",
  "reading.perPage": "clear",
  "reading.discourageSearchEngines": "clear",
  "maps.urlTemplate": "clear",
  "theme.active": "clear",
  "media.maxBytes": "none",
  "media.allowedMimeTypes": "none",
  "media.pdfDisposition": "none",
  "smtp.password": "none",
};

/** A setting's effect; one this table does not know empties the cache, to be safe. */
export function settingPageEffect(key: string): "clear" | "none" | "unclassified" {
  if (key.startsWith(THEME_TOKENS_SETTING_PREFIX)) return "clear";
  // A theme's settings change what its templates show (ADR 0058).
  if (key.startsWith(THEME_SETTING_PREFIX)) return "clear";
  // A plugin's setting may change what it renders, or move its URLs (ADR 0047).
  if (key.startsWith("plugin.")) return "clear";
  return SETTING_PAGE_EFFECTS[key] ?? "unclassified";
}

/** What an event does: the tags to drop, `"clear"`, or `null` for nothing. */
export function pageInvalidation<N extends ChangeEventName>(
  name: N,
  event: ChangeEventMap[N],
): readonly string[] | "clear" | null {
  const e = event as ChangeEventMap[ChangeEventName];
  switch (name) {
    case "entries:changed": {
      const { collection, ids } = e as ChangeEventMap["entries:changed"];
      // The listings of its collection, and every page that shows one of them.
      return [`collection:${collection}`, ...ids.map((id) => `entry:${id}`)];
    }
    case "term:changed": {
      const { taxonomy, id } = e as ChangeEventMap["term:changed"];
      return [`term:${id}`, `taxonomy:${taxonomy}`];
    }
    case "singleton:changed":
      return [`singleton:${(e as ChangeEventMap["singleton:changed"]).slug}`];
    case "menus:changed":
      return [...(e as ChangeEventMap["menus:changed"]).tags];
    case "media:changed":
      return [`media:${(e as ChangeEventMap["media:changed"]).id}`];
    case "user:changed":
      return [`user:${(e as ChangeEventMap["user:changed"]).id}`];
    case "settings:changed":
      return (e as ChangeEventMap["settings:changed"]).keys.some(
        (key) => settingPageEffect(key) !== "none",
      )
        ? "clear"
        : null;
    case "definitions:changed":
      return "clear";
    default:
      return "clear";
  }
}
