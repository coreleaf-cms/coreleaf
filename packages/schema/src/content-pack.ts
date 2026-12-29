// The content pack (ADR 0063): a starter's sample content, loaded once into an
// empty site through the core's services. A public contract: version 1 is
// closed, and any change, even an optional key, is a new version.
//
// This schema checks what the file says on its own: shapes, limits, unique
// keys and the references between its own parts. What depends on the site's
// definitions (which field is a relation or a media field, a block's attrs, a
// theme setting's type) is checked when the pack is resolved against them.
import { z } from "zod";
import { CollectionSlugSchema, FieldNameSchema } from "./collection.ts";
import { EntrySlugSchema } from "./entry.ts";
import { MENU_LIMITS, MenuItemLabelSchema, MenuNameSchema, MenuUrlSchema } from "./menu.ts";
import { FRONT_PAGE_INDEX, LocaleTagSchema, MAX_PER_PAGE } from "./settings.ts";
import { MenuLocationNameSchema } from "./theme.ts";
import { themeOfSettingKey } from "./theme-settings.ts";

/** The limits of version 1: broad, but fixed, since a new one would be a new version. */
export const CONTENT_PACK_LIMITS = {
  /** Bytes of a `content.<locale>.json` file. */
  bytes: 5 * 1024 * 1024,
  /** Entries of the pack, every collection's. */
  entries: 1000,
  /** Terms of the pack, every taxonomy's. */
  terms: 500,
  /** Media files of the pack. */
  media: 200,
  /** Menus of the pack, one per location. */
  menus: 20,
  /** Items of one menu, nested ones included: the core's own limit. */
  menuItems: MENU_LIMITS.items,
  /** Singletons of the pack. */
  singletons: 100,
  /** Characters of a file's path. */
  path: 512,
  /** Characters of a media item's alt text. */
  alt: 500,
  /** Characters of a term's description. */
  description: 1000,
} as const;

/** The versions this CoreLeaf reads. */
export const CONTENT_PACK_VERSIONS = [1] as const;

const WINDOWS_DRIVE = /^[a-zA-Z]:/;

/**
 * A file of the pack, by its path from the pack's folder: `/`-separated,
 * relative, with no empty, `.` or `..` segment, so it cannot leave the folder.
 * Symbolic links are refused when the file is read.
 */
export const ContentPackPathSchema = z
  .string()
  .min(1)
  .max(CONTENT_PACK_LIMITS.path)
  .superRefine((path, ctx) => {
    const problem = path.startsWith("/")
      ? "an absolute path"
      : WINDOWS_DRIVE.test(path)
        ? "a drive letter"
        : path.includes("\\")
          ? "a backslash; use /"
          : path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
            ? "an empty, . or .. segment"
            : null;
    if (problem !== null) {
      ctx.addIssue({
        code: "custom",
        message: `A file's path stays inside the pack: this one has ${problem}`,
        params: { code: "pack_path" },
      });
    }
  });

/** A media file of the pack, wherever the site would take a media item. */
export const ContentPackFileRefSchema = z.strictObject({ file: ContentPackPathSchema });
export type ContentPackFileRef = z.output<typeof ContentPackFileRefSchema>;

/** An entry of the pack, by its collection and slug. */
export const ContentPackEntryRefSchema = z.strictObject({
  collection: CollectionSlugSchema,
  slug: EntrySlugSchema,
});
export type ContentPackEntryRef = z.output<typeof ContentPackEntryRefSchema>;

/** A term of the pack, by its taxonomy and slug. */
export const ContentPackTermRefSchema = z.strictObject({
  taxonomy: CollectionSlugSchema,
  slug: EntrySlugSchema,
});
export type ContentPackTermRef = z.output<typeof ContentPackTermRefSchema>;

/** The prefix of a link to an entry of the pack: `entry:<collection>/<slug>`. */
export const PACK_ENTRY_LINK_PREFIX = "entry:";

/** The entry an `entry:<collection>/<slug>` link names, or `null` when it is not one. */
export function parsePackEntryLink(href: string): ContentPackEntryRef | null {
  if (!href.startsWith(PACK_ENTRY_LINK_PREFIX)) return null;
  const rest = href.slice(PACK_ENTRY_LINK_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash < 0) return null;
  const parsed = ContentPackEntryRefSchema.safeParse({
    collection: rest.slice(0, slash),
    slug: rest.slice(slash + 1),
  });
  return parsed.success ? parsed.data : null;
}

export const ContentPackMediaSchema = z.strictObject({
  file: ContentPackPathSchema,
  /** Plain text in the pack's language; absent for a decorative image. */
  alt: z.string().trim().max(CONTENT_PACK_LIMITS.alt).optional(),
});

export const ContentPackTermSchema = z.strictObject({
  taxonomy: CollectionSlugSchema,
  slug: EntrySlugSchema,
  name: z.string().trim().min(1).max(200),
  /** Plain text, which a theme may show on the term's page. */
  description: z.string().trim().max(CONTENT_PACK_LIMITS.description).optional(),
  /** Another term of the same taxonomy in the pack, by slug. */
  parent: EntrySlugSchema.nullable().default(null),
});

/** The statuses an entry may have in a pack: never `scheduled`, whose date is in the future. */
export const CONTENT_PACK_ENTRY_STATUSES = ["draft", "review", "published", "archived"] as const;

export const ContentPackEntrySchema = z.strictObject({
  collection: CollectionSlugSchema,
  slug: EntrySlugSchema,
  status: z.enum(CONTENT_PACK_ENTRY_STATUSES),
  /** Never in the future, which the loader checks against its clock. */
  publishedAt: z.iso.datetime({ offset: true }).optional(),
  /** Another entry of the same collection in the pack, by slug. */
  parent: EntrySlugSchema.nullable().default(null),
  /** The collection's fields; which value is a reference follows each field's type. */
  fields: z.record(FieldNameSchema, z.unknown()).default({}),
  /** Terms of the pack by taxonomy, by slug. */
  terms: z.record(CollectionSlugSchema, z.array(EntrySlugSchema).max(100)).default({}),
});

const MENU_TARGETS = ["entry", "term", "archive", "url"] as const;

const menuItemShape = {
  /** Empty takes the title or name of what the item points to; a `url` needs one. */
  label: MenuItemLabelSchema.default(""),
  entry: ContentPackEntryRefSchema.optional(),
  term: ContentPackTermRefSchema.optional(),
  /** A collection's archive, by the collection's slug. */
  archive: CollectionSlugSchema.optional(),
  url: MenuUrlSchema.optional(),
};

type MenuItemValue = { label: string } & Partial<Record<(typeof MENU_TARGETS)[number], unknown>>;

function checkMenuTarget(item: MenuItemValue, ctx: z.RefinementCtx): void {
  const targets = MENU_TARGETS.filter((target) => item[target] !== undefined);
  if (targets.length !== 1) {
    ctx.addIssue({
      code: "custom",
      message:
        targets.length === 0
          ? "A menu item points at one of entry, term, archive or url"
          : `A menu item points at one target, not ${targets.join(" and ")}`,
      params: { code: "menu_target" },
    });
  }
  if (item.url !== undefined && item.label === "") {
    ctx.addIssue({
      code: "custom",
      path: ["label"],
      message: "An item with a custom URL needs a label",
      params: { code: "required" },
    });
  }
}

/** An item under a top-level item: menus nest one level, as the core's do. */
export const ContentPackMenuChildSchema = z
  .strictObject(menuItemShape)
  .superRefine(checkMenuTarget);

export const ContentPackMenuItemSchema = z
  .strictObject({
    ...menuItemShape,
    /** Items under this one, in order. */
    children: z.array(ContentPackMenuChildSchema).optional(),
  })
  .superRefine(checkMenuTarget);

export const ContentPackMenuSchema = z
  .strictObject({
    /** The theme's location it fills. */
    location: MenuLocationNameSchema,
    /** The name the admin shows. */
    name: MenuNameSchema,
    items: z.array(ContentPackMenuItemSchema),
  })
  .superRefine((menu, ctx) => {
    const count = menu.items.reduce((sum, item) => sum + 1 + (item.children?.length ?? 0), 0);
    if (count > CONTENT_PACK_LIMITS.menuItems) {
      ctx.addIssue({
        code: "custom",
        path: ["items"],
        message: `A menu holds at most ${CONTENT_PACK_LIMITS.menuItems} items, nested ones included; this one has ${count}`,
        params: { code: "too_big" },
      });
    }
  });

export const ContentPackSingletonSchema = z.strictObject({
  singleton: CollectionSlugSchema,
  fields: z.record(FieldNameSchema, z.unknown()).default({}),
});

/** The core's settings a pack may set, by key; the active theme's settings are added to these. */
export const CONTENT_PACK_SETTINGS = {
  /** A page of the pack, or `posts` for the posts' index. */
  "reading.frontPage": z.union([z.literal(FRONT_PAGE_INDEX), ContentPackEntryRefSchema]),
  "reading.postsPage": ContentPackEntryRefSchema.nullable(),
  "reading.perPage": z.int().min(1).max(MAX_PER_PAGE),
  "site.tagline": z.string().trim().max(200),
  "site.logo": ContentPackFileRefSchema.nullable(),
  "site.icon": ContentPackFileRefSchema.nullable(),
} as const;

/**
 * A closed list: the keys of `CONTENT_PACK_SETTINGS`, and
 * `theme.settings.<theme>.<name>` for the active theme's settings, whose
 * values follow each setting's type. Never secrets, users nor plugins.
 */
export const ContentPackSettingsSchema = z
  .object(
    Object.fromEntries(
      Object.entries(CONTENT_PACK_SETTINGS).map(([key, schema]) => [key, schema.optional()]),
    ) as {
      [K in keyof typeof CONTENT_PACK_SETTINGS]: z.ZodOptional<(typeof CONTENT_PACK_SETTINGS)[K]>;
    },
  )
  .catchall(z.unknown())
  .superRefine((settings, ctx) => {
    for (const key of Object.keys(settings)) {
      if (key in CONTENT_PACK_SETTINGS || themeOfSettingKey(key) !== null) continue;
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `A pack sets the front page, reading, the tagline, the logo, the icon and the theme's settings (theme.settings.<theme>.<name>), not "${key}"`,
        params: { code: "pack_setting" },
      });
    }
  });

const entryKey = (collection: string, slug: string) => `${collection}/${slug}`;
const termKey = (taxonomy: string, slug: string) => `${taxonomy}/${slug}`;

/** A content pack, version 1. */
export const ContentPackSchema = z
  .strictObject({
    /** For editors; the CMS ignores it. */
    $schema: z.string().max(2000).optional(),
    version: z.literal(1),
    /** The language its texts are written in; entries load in the site's default language. */
    locale: LocaleTagSchema,
    media: z.array(ContentPackMediaSchema).max(CONTENT_PACK_LIMITS.media).default([]),
    terms: z.array(ContentPackTermSchema).max(CONTENT_PACK_LIMITS.terms).default([]),
    entries: z.array(ContentPackEntrySchema).max(CONTENT_PACK_LIMITS.entries).default([]),
    menus: z.array(ContentPackMenuSchema).max(CONTENT_PACK_LIMITS.menus).default([]),
    singletons: z.array(ContentPackSingletonSchema).max(CONTENT_PACK_LIMITS.singletons).default([]),
    settings: ContentPackSettingsSchema.default({}),
  })
  .superRefine((pack, ctx) => {
    const issue = (path: (string | number)[], message: string, code: string) =>
      ctx.addIssue({ code: "custom", path, message, params: { code } });

    // Unique keys.
    const files = new Set<string>();
    pack.media.forEach((media, i) => {
      if (files.has(media.file))
        issue(["media", i, "file"], `"${media.file}" is listed twice`, "duplicate");
      files.add(media.file);
    });
    const terms = new Map<string, (typeof pack.terms)[number]>();
    pack.terms.forEach((term, i) => {
      const key = termKey(term.taxonomy, term.slug);
      if (terms.has(key))
        issue(["terms", i, "slug"], `The term "${key}" is listed twice`, "duplicate");
      terms.set(key, term);
    });
    const entries = new Map<string, (typeof pack.entries)[number]>();
    pack.entries.forEach((entry, i) => {
      const key = entryKey(entry.collection, entry.slug);
      if (entries.has(key))
        issue(["entries", i, "slug"], `The entry "${key}" is listed twice`, "duplicate");
      entries.set(key, entry);
    });
    const locations = new Set<string>();
    pack.menus.forEach((menu, i) => {
      if (locations.has(menu.location)) {
        issue(
          ["menus", i, "location"],
          `The location "${menu.location}" has two menus`,
          "duplicate",
        );
      }
      locations.add(menu.location);
    });
    const singletons = new Set<string>();
    pack.singletons.forEach((singleton, i) => {
      if (singletons.has(singleton.singleton)) {
        issue(
          ["singletons", i, "singleton"],
          `"${singleton.singleton}" is listed twice`,
          "duplicate",
        );
      }
      singletons.add(singleton.singleton);
    });

    // The site is empty when a pack loads, so what the pack names is in the pack.
    const entryRef = (path: (string | number)[], ref: { collection: string; slug: string }) => {
      if (!entries.has(entryKey(ref.collection, ref.slug))) {
        issue(
          path,
          `No entry "${entryKey(ref.collection, ref.slug)}" in the pack`,
          "pack_reference",
        );
      }
    };
    const termRef = (path: (string | number)[], ref: { taxonomy: string; slug: string }) => {
      if (!terms.has(termKey(ref.taxonomy, ref.slug))) {
        issue(path, `No term "${termKey(ref.taxonomy, ref.slug)}" in the pack`, "pack_reference");
      }
    };
    const fileRef = (path: (string | number)[], ref: { file: string } | null | undefined) => {
      if (ref && !files.has(ref.file)) {
        issue(path, `"${ref.file}" is not in the pack's media`, "pack_reference");
      }
    };

    // Parents: in the pack, in the same collection or taxonomy, without cycles.
    const parentsOf = <T extends { slug: string; parent: string | null }>(
      list: T[],
      key: (item: T, slug: string) => string,
      byKey: Map<string, T>,
      section: "terms" | "entries",
      what: string,
    ) => {
      list.forEach((item, i) => {
        if (item.parent === null) return;
        if (!byKey.has(key(item, item.parent))) {
          issue(
            [section, i, "parent"],
            `No ${what} "${key(item, item.parent)}" in the pack`,
            "pack_reference",
          );
          return;
        }
        const own = key(item, item.slug);
        const seen = new Set<string>([own]);
        let current: T | undefined = item;
        while (current !== undefined && current.parent !== null) {
          const next = key(current, current.parent);
          if (seen.has(next)) {
            issue(
              [section, i, "parent"],
              `The parents of the ${what} "${own}" form a cycle`,
              "pack_cycle",
            );
            return;
          }
          seen.add(next);
          current = byKey.get(next);
        }
      });
    };
    parentsOf(pack.terms, (term, slug) => termKey(term.taxonomy, slug), terms, "terms", "term");
    parentsOf(
      pack.entries,
      (entry, slug) => entryKey(entry.collection, slug),
      entries,
      "entries",
      "entry",
    );

    pack.entries.forEach((entry, i) => {
      for (const [taxonomy, slugs] of Object.entries(entry.terms)) {
        slugs.forEach((slug, j) => {
          termRef(["entries", i, "terms", taxonomy, j], { taxonomy, slug });
        });
      }
    });

    pack.menus.forEach((menu, i) => {
      const check = (
        item: { entry?: ContentPackEntryRef | undefined; term?: ContentPackTermRef | undefined },
        path: (string | number)[],
      ) => {
        if (item.entry) entryRef([...path, "entry"], item.entry);
        if (item.term) termRef([...path, "term"], item.term);
      };
      menu.items.forEach((item, j) => {
        check(item, ["menus", i, "items", j]);
        item.children?.forEach((child, k) => {
          check(child, ["menus", i, "items", j, "children", k]);
        });
      });
    });

    const { settings } = pack;
    const front = settings["reading.frontPage"];
    if (front !== undefined && front !== FRONT_PAGE_INDEX)
      entryRef(["settings", "reading.frontPage"], front);
    const posts = settings["reading.postsPage"];
    if (posts) entryRef(["settings", "reading.postsPage"], posts);
    fileRef(["settings", "site.logo"], settings["site.logo"]);
    fileRef(["settings", "site.icon"], settings["site.icon"]);
  });

export type ContentPackInput = z.input<typeof ContentPackSchema>;
export type ContentPack = z.output<typeof ContentPackSchema>;
