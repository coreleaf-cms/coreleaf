import { hasManualOrder, resolveSlugSource } from "@coreleaf/schema";
import type { SchemaRegistry } from "./registry.ts";
import type { SiteNotice } from "./site-notices.ts";
import type { ActiveTheme } from "./themes.ts";

/**
 * The notices of the active theme's queries (ADR 0027): its data blocks'
 * queries naming a definition the site does not have (a collection, a singleton, a taxonomy, a menu location of
 * the theme) or asking what it cannot give (an order the collection does
 * not have, `expand` on a field that is not a relation). Computed when they
 * are read and memoized per activation and registry revision, so a
 * definition change shows at once. At runtime such a
 * query gives an empty result, never an error.
 */
export function themeQueryNotices(theme: ActiveTheme, registry: SchemaRegistry): SiteNotice[] {
  const revision = registry.revision();
  const known = memo.get(theme);
  if (known !== undefined && known.registry === registry && known.revision === revision) {
    return known.notices;
  }
  const notices = computeNotices(theme, registry);
  memo.set(theme, { registry, revision, notices });
  return notices;
}

/** Per activation (each one is a new `ActiveTheme`): the notices and the registry revision they were computed at. */
const memo = new WeakMap<
  ActiveTheme,
  { registry: SchemaRegistry; revision: number; notices: SiteNotice[] }
>();

function computeNotices(theme: ActiveTheme, registry: SchemaRegistry): SiteNotice[] {
  const notices = new Map<string, SiteNotice>();
  const add = (code: SiteNotice["code"], where: string, message: string) => {
    const notice = { code, subject: `theme:${theme.name}:${where}`, message };
    notices.set(`${code}\n${notice.subject}\n${message}`, notice);
  };

  const locations = new Set(Object.keys(theme.manifest.menuLocations));
  for (const { template, queries } of theme.queries) {
    for (const [name, query] of Object.entries(queries)) {
      const where = `${template}.${name}`;
      const missing = (what: string, slug: string) =>
        add(
          "theme_query_reference",
          where,
          `The query "${name}" of "${template}" reads the ${what} "${slug}", which the site does not have: it gives nothing`,
        );
      switch (query.kind) {
        case "entries":
        case "entry": {
          const registered = registry.collections.get(query.collection);
          if (registered === undefined) {
            missing("collection", query.collection);
            break;
          }
          const { collection } = registered;
          for (const field of query.expand) {
            if (collection.fields.find((f) => f.name === field)?.type !== "relation") {
              add(
                "theme_query_reference",
                where,
                `The query "${name}" of "${template}" expands "${field}", which is not a relation field of "${query.collection}": it gives null`,
              );
            }
          }
          if (query.kind === "entries") {
            for (const taxonomy of Object.keys(query.terms)) {
              if (registry.taxonomies.get(taxonomy) === undefined) missing("taxonomy", taxonomy);
            }
            const { by } = query.order;
            const unavailable =
              (by === "position" && !hasManualOrder(collection)) ||
              (by === "title" && resolveSlugSource(collection) === null);
            if (unavailable) {
              add(
                "theme_query_reference",
                where,
                `The query "${name}" of "${template}" sorts "${query.collection}" by ${by}, which it does not have: it is sorted by publication date`,
              );
            }
          }
          break;
        }
        case "singleton":
          if (registry.singletons.get(query.slug) === undefined) missing("singleton", query.slug);
          break;
        case "terms":
          if (registry.taxonomies.get(query.taxonomy) === undefined) {
            missing("taxonomy", query.taxonomy);
          }
          break;
        case "menu":
          if (!locations.has(query.location)) {
            add(
              "theme_query_reference",
              where,
              `The query "${name}" of "${template}" reads the menu location "${query.location}", which theme.json does not declare: it gives nothing`,
            );
          }
          break;
      }
    }
  }
  return [...notices.values()];
}
