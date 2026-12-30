import { ENTRY_STATUSES } from "@coreleaf/schema";
import { api, type EntryResponse, MAX_PAGE_SIZE, type TermResponse } from "@coreleaf/sdk";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { cms } from "./client.ts";
import { getDefinition } from "./structure/requests.ts";

/**
 * The data of the routes, shared by their loaders (in the router, eager) and
 * their screens (lazy chunks), so data and code load in parallel.
 */

export const collectionsQuery = queryOptions({
  queryKey: ["definitions", "collections"],
  queryFn: () => cms.request(api.schema.collections.list, { query: { limit: 100 } }),
});

export const singletonsQuery = queryOptions({
  queryKey: ["definitions", "singletons"],
  queryFn: () => cms.request(api.schema.singletons.list, { query: { limit: 100 } }),
});

export const taxonomiesQuery = queryOptions({
  queryKey: ["definitions", "taxonomies"],
  queryFn: () => cms.request(api.schema.taxonomies.list, { query: { limit: 100 } }),
});

/** The kinds of definition in the Structure section, as their API paths name them. */
export const DEFINITION_KINDS = ["collections", "singletons", "taxonomies"] as const;
export type DefinitionKind = (typeof DEFINITION_KINDS)[number];
export const isDefinitionKind = (kind: string): kind is DefinitionKind =>
  (DEFINITION_KINDS as readonly string[]).includes(kind);

/** A definition with where it was created (`code` or `runtime`), for the Structure editor. */
export const describedDefinitionQuery = (kind: DefinitionKind, slug: string) =>
  queryOptions({
    queryKey: ["definitions", kind, slug, "described"],
    queryFn: () => getDefinition(kind, slug),
  });

export const taxonomyQuery = (slug: string) =>
  queryOptions({
    queryKey: ["definitions", "taxonomies", slug],
    queryFn: async () =>
      (await cms.request(api.schema.taxonomies.get, { params: { slug } })).definition,
    staleTime: 60_000,
  });

/** Every term of a taxonomy, page after page: the screen shows them as one tree. */
export const termsQuery = (taxonomy: string) =>
  queryOptions({
    queryKey: ["terms", taxonomy],
    queryFn: async (): Promise<TermResponse[]> => {
      const all: TermResponse[] = [];
      for (let offset = 0; ; offset += MAX_PAGE_SIZE) {
        const page = await cms.request(api.terms.list, {
          params: { taxonomy },
          query: { limit: MAX_PAGE_SIZE, offset },
        });
        all.push(...page.items);
        if (page.items.length < MAX_PAGE_SIZE || all.length >= page.total) return all;
      }
    },
  });

export const collectionQuery = (slug: string) =>
  queryOptions({
    queryKey: ["definitions", "collections", slug],
    queryFn: async () =>
      (await cms.request(api.schema.collections.get, { params: { slug } })).definition,
    staleTime: 60_000,
  });

export const singletonDefinitionQuery = (slug: string) =>
  queryOptions({
    queryKey: ["definitions", "singletons", slug],
    queryFn: async () =>
      (await cms.request(api.schema.singletons.get, { params: { slug } })).definition,
  });

export const entryQuery = (collection: string, id: string) =>
  queryOptions({
    queryKey: ["entries", collection, id],
    queryFn: () => cms.request(api.entries.get, { params: { collection, id } }),
  });

export const singletonQuery = (slug: string) =>
  queryOptions({
    queryKey: ["singletons", slug],
    queryFn: () => cms.request(api.singletons.get, { params: { slug } }),
  });

export const settingsQuery = queryOptions({
  queryKey: ["settings"],
  queryFn: () => cms.request(api.settings.list),
});

/** Drift of the config files and the secrets' state (`config:manage`, ADR 0010). */
export const configStatusQuery = queryOptions({
  queryKey: ["config", "status"],
  // Its contract loads with it, out of the boot (the redesign's R-0).
  queryFn: async () => cms.request((await import("@coreleaf/sdk/status")).configStatus),
});

/** Hooks the circuit breaker switched off, and its events (`settings:manage`, ADR 0008). */
export const hookEventsQuery = queryOptions({
  queryKey: ["system", "hooks"],
  queryFn: () => cms.request(api.system.hooks),
});

/** Site notices, themes, unknown types and template errors (`GET /api/system/status`). */
/** The starter's sample content: polled while it loads (ADR 0063). */
export const sampleContentQuery = queryOptions({
  queryKey: ["system", "sample-content"],
  queryFn: () => cms.request(api.system.sampleContent.status),
  refetchInterval: (query) => (query.state.data?.status === "loading" ? 1500 : false),
});

export const systemStatusQuery = queryOptions({
  queryKey: ["system", "status"],
  queryFn: async () => cms.request((await import("@coreleaf/sdk/status")).systemStatus),
});

/** The named templates the active theme offers for a collection's entries. */
export const namedTemplatesQuery = (collection: string) =>
  queryOptions({
    queryKey: ["templates", collection],
    queryFn: () => cms.request(api.entries.templates, { params: { collection } }),
  });

/** What else the template of an entry's page shows, for its editor; fetched again on every visit. */
export const templateReadsQuery = (collection: string, id: string, template: string | null) =>
  queryOptions({
    // Its template in the key: saving another one asks again.
    queryKey: ["template-reads", collection, id, template],
    queryFn: () => cms.request(api.entries.templateReads, { params: { collection, id } }),
    staleTime: 0,
  });

/** Settings → Appearance: the themes, and the active one's tokens (`theme:manage`). */
export const appearanceThemesQuery = queryOptions({
  queryKey: ["appearance", "themes"],
  queryFn: () => cms.request(api.appearance.themes),
});

export const appearanceTokensQuery = queryOptions({
  queryKey: ["appearance", "tokens"],
  queryFn: () => cms.request(api.appearance.tokens),
});

/** The active theme's settings (ADR 0058): the section shows only when it declares some. */
export const appearanceSettingsQuery = queryOptions({
  queryKey: ["appearance", "settings"],
  queryFn: () => cms.request(api.appearance.settings),
});

export const menusQuery = queryOptions({
  queryKey: ["menus"],
  queryFn: () => cms.request(api.menus.list),
});

export const menuQuery = (id: string) =>
  queryOptions({
    queryKey: ["menus", id],
    queryFn: () => cms.request(api.menus.get, { params: { id } }),
  });

export const menuLocationsQuery = queryOptions({
  queryKey: ["menu-locations"],
  queryFn: () => cms.request(api.menuLocations.list),
});

/** The sections of Appearance, in menu order. */
export const APPEARANCE_SECTIONS = ["theme", "tokens", "settings"] as const;
export const AppearanceSectionSchema = z.enum(APPEARANCE_SECTIONS);
export type AppearanceSection = z.infer<typeof AppearanceSectionSchema>;

/** The capability each section of Appearance needs. */
const APPEARANCE_CAPABILITY = {
  theme: "theme:manage",
  tokens: "theme:manage",
  settings: "theme:manage",
} as const satisfies Record<AppearanceSection, string>;

/** The sections of Appearance the user's capabilities open, in menu order. */
export function appearanceSections(capabilities: readonly string[]): AppearanceSection[] {
  return APPEARANCE_SECTIONS.filter((section) =>
    capabilities.includes(APPEARANCE_CAPABILITY[section]),
  );
}

/** The site's name, URL and language (`GET /api/site`); refreshed when the settings are saved. */
export const siteQuery = queryOptions({
  queryKey: ["site"],
  queryFn: () => cms.request(api.site),
  staleTime: 5 * 60_000,
});

/** The sections of the settings screen, each with its own address. */
export const SETTINGS_SECTIONS = [
  "general",
  "social",
  "reading",
  "language",
  "links",
  "media",
  "secrets",
  "config",
  "system",
  "email",
  "backups",
] as const;
export const SettingsSectionSchema = z.enum(SETTINGS_SECTIONS);
export type SettingsSection = z.infer<typeof SettingsSectionSchema>;

/** The capability each section of the settings needs (D4 of phase 2 task 10). */
const SECTION_CAPABILITY: Record<SettingsSection, string> = {
  general: "settings:manage",
  social: "settings:manage",
  reading: "settings:manage",
  language: "settings:manage",
  links: "settings:manage",
  media: "settings:manage",
  secrets: "settings:manage",
  config: "config:manage",
  system: "settings:manage",
  email: "settings:manage",
  backups: "settings:manage",
};

/** The sections the capabilities open, in menu order. */
export const settingsSections = (capabilities: readonly string[]): SettingsSection[] =>
  SETTINGS_SECTIONS.filter((section) => capabilities.includes(SECTION_CAPABILITY[section]));

/** The filters of an entries list, in the URL so a list can be linked and reloaded. */
export const EntryListSearchSchema = z.object({
  q: z.string().optional(),
  status: z.enum(ENTRY_STATUSES).optional(),
  /** A user id, or `me`. */
  author: z.string().optional(),
  term: z.string().optional(),
  trashed: z.literal("only").optional(),
  /** Absent: `manual` in a sortable collection, else `updated`. */
  order: z.enum(["manual", "updated", "created", "published", "slug"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  /** Entries per page (R-5): 20 when absent. */
  perPage: z.coerce
    .number()
    .pipe(z.union([z.literal(20), z.literal(50), z.literal(100)]))
    .optional(),
});

export type EntryListSearch = z.infer<typeof EntryListSearchSchema>;

export const ENTRIES_PER_PAGE = 20;

/** The page sizes the list offers. */
export const PAGE_SIZES = [20, 50, 100] as const;

const ORDERS = {
  manual: { orderBy: "position", direction: "asc" },
  updated: { orderBy: "updatedAt", direction: "desc" },
  created: { orderBy: "createdAt", direction: "desc" },
  published: { orderBy: "publishedAt", direction: "desc" },
  slug: { orderBy: "slug", direction: "asc" },
} as const;

export type EntryListOrder = NonNullable<EntryListSearch["order"]>;

/** The order a collection's list opens with: by hand when it is sortable. */
export function defaultOrderOf(collection: {
  supports: { sortable?: boolean; hierarchical?: boolean };
}): EntryListOrder {
  return collection.supports.sortable === true && collection.supports.hierarchical !== true
    ? "manual"
    : "updated";
}

/**
 * Up to this many entries, a list in manual order shows them all, to drag;
 * past it, it keeps its pages and moves with "Move up", "Move down" and "Move
 * to position…". Two of the API's pages.
 */
export const MANUAL_ORDER_LIMIT = 200;

/** One page of a collection's entries; `me` is the signed-in user's id. */
export const entriesQuery = (
  collection: string,
  search: EntryListSearch,
  me: string,
  fallback: EntryListOrder = "updated",
) =>
  queryOptions({
    queryKey: ["entries", collection, "list", search, me, fallback],
    queryFn: () => {
      const page = search.page ?? 1;
      const size = search.perPage ?? ENTRIES_PER_PAGE;
      const author = search.author === "me" ? me : search.author;
      return cms.request(api.entries.list, {
        params: { collection },
        query: {
          limit: size,
          offset: (page - 1) * size,
          ...ORDERS[search.order ?? fallback],
          ...(search.q !== undefined && search.q.trim() !== "" && { q: search.q.trim() }),
          ...(search.status !== undefined && { status: search.status }),
          ...(author !== undefined && { author }),
          ...(search.term !== undefined && { term: search.term }),
          ...(search.trashed !== undefined && { trashed: search.trashed }),
        },
      });
    },
  });

/** How many entries of a collection wait for review. */
/**
 * Live entries by collection and status, as the user may see them (ADR 0051).
 * Its contract is a module of its own, loaded when the dashboard asks.
 */
export const entryCountsQuery = queryOptions({
  queryKey: ["entries", "counts"],
  queryFn: async () =>
    (await cms.request((await import("@coreleaf/sdk/overview")).entryCounts)).items,
});

/** The entries edited last across collections, as the user may see them (ADR 0051). */
export const recentEntriesQuery = queryOptions({
  queryKey: ["entries", "recent"],
  queryFn: async () =>
    (
      await cms.request((await import("@coreleaf/sdk/overview")).recentEntries, {
        query: { limit: 10 },
      })
    ).items,
});

/** How many media files the user can see: the total of a one-item page. */
export const mediaTotalQuery = queryOptions({
  queryKey: ["media", "total"],
  queryFn: async () => (await cms.request(api.media.list, { query: { limit: 1 } })).total,
});

/** How many users the site has (`users:manage`): the total of a one-item page. */
export const usersTotalQuery = queryOptions({
  queryKey: ["users", "total"],
  queryFn: async () => (await cms.request(api.users.list, { query: { limit: 1 } })).total,
});

/** Authors to filter by (public profiles); needs `content:read_private`. */
export const authorsQuery = queryOptions({
  queryKey: ["authors"],
  queryFn: () => cms.request(api.authors, { query: { limit: 100 } }),
  staleTime: 60_000,
});

/** Every entry of a hierarchical collection outside the trash, for its tree. */
/**
 * Every live entry of a sortable collection in its manual order, up to
 * `MANUAL_ORDER_LIMIT`; `total` says whether there are more.
 */
export const entriesInOrderQuery = (collection: string) =>
  queryOptions({
    queryKey: ["entries", collection, "manual"],
    queryFn: async () => {
      const items: EntryResponse[] = [];
      let total = 0;
      while (items.length < MANUAL_ORDER_LIMIT) {
        const page = await cms.request(api.entries.list, {
          params: { collection },
          query: {
            limit: 100,
            offset: items.length,
            trashed: "exclude",
            orderBy: "position",
            direction: "asc",
          },
        });
        total = page.total;
        items.push(...page.items);
        if (page.items.length === 0 || items.length >= page.total) break;
      }
      return { items, total };
    },
  });

/** The live entry at an index of a collection's manual order, or null past its end. */
export async function entryAtPosition(
  collection: string,
  index: number,
): Promise<EntryResponse | null> {
  const page = await cms.request(api.entries.list, {
    params: { collection },
    query: { limit: 1, offset: index, trashed: "exclude", orderBy: "position", direction: "asc" },
  });
  return page.items[0] ?? null;
}

export const entriesTreeQuery = (collection: string) =>
  queryOptions({
    queryKey: ["entries", collection, "tree"],
    queryFn: async () => {
      const items: EntryResponse[] = [];
      for (;;) {
        const page = await cms.request(api.entries.list, {
          params: { collection },
          query: { limit: 100, offset: items.length, trashed: "exclude", orderBy: "position" },
        });
        items.push(...page.items);
        if (page.items.length === 0 || items.length >= page.total) return items;
      }
    },
  });
