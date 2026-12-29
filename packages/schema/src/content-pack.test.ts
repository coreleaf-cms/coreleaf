import { describe, expect, it } from "vitest";
import {
  CONTENT_PACK_LIMITS,
  type ContentPackInput,
  ContentPackSchema,
  parsePackEntryLink,
} from "./content-pack.ts";

const pack = (overrides: Partial<ContentPackInput> = {}): ContentPackInput => ({
  version: 1,
  locale: "en",
  media: [{ file: "media/harbor.jpg", alt: "Boats in a harbor at dawn" }],
  terms: [
    { taxonomy: "categories", slug: "travel", name: "Travel" },
    { taxonomy: "categories", slug: "islands", name: "Islands", parent: "travel" },
  ],
  entries: [
    { collection: "pages", slug: "home", status: "published" },
    { collection: "pages", slug: "about", status: "published", parent: "home" },
    {
      collection: "posts",
      slug: "hello",
      status: "published",
      publishedAt: "2026-01-05T10:00:00Z",
      fields: { title: "Hello", cover: { file: "media/harbor.jpg" } },
      terms: { categories: ["travel", "islands"] },
    },
  ],
  menus: [
    {
      location: "primary",
      name: "Main menu",
      items: [
        { label: "About", entry: { collection: "pages", slug: "about" } },
        {
          label: "Topics",
          archive: "posts",
          children: [
            { term: { taxonomy: "categories", slug: "travel" } },
            { label: "Elsewhere", url: "https://example.org" },
          ],
        },
      ],
    },
  ],
  singletons: [{ singleton: "footer", fields: { note: "Hi" } }],
  settings: {
    "reading.frontPage": { collection: "pages", slug: "home" },
    "site.logo": { file: "media/harbor.jpg" },
    "theme.settings.cms-theme-base.accent": "teal",
  },
  ...overrides,
});

const issuesOf = (input: unknown) => {
  const result = ContentPackSchema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        code: (issue as { params?: { code?: string } }).params?.code ?? issue.code,
      }));
};

describe("the content pack, version 1", () => {
  it("accepts media, nested terms and pages, a menu with the four targets, singletons and settings", () => {
    const parsed = ContentPackSchema.parse({ $schema: "./x.json", ...pack() });
    expect(parsed.entries[0]).toMatchObject({ parent: null, fields: {}, terms: {} });
    expect(parsed.terms[0]?.parent).toBeNull();
    expect(parsed.menus[0]?.items[1]?.children?.[0]?.label).toBe("");
  });

  it("is closed: an unknown key anywhere is refused", () => {
    expect(issuesOf({ ...pack(), authors: [] })).toEqual([{ path: "", code: "unrecognized_keys" }]);
    expect(issuesOf(pack({ media: [{ file: "a.jpg", credit: "x" } as never] }))).toContainEqual({
      path: "media.0",
      code: "unrecognized_keys",
    });
  });

  it("reads version 1 only, and a canonical locale", () => {
    expect(issuesOf({ ...pack(), version: 2 })).toEqual([
      { path: "version", code: "invalid_value" },
    ]);
    expect(issuesOf(pack({ locale: "es-mx" }))).toEqual([{ path: "locale", code: "custom" }]);
    expect(issuesOf(pack({ locale: "es-MX" }))).toEqual([]);
  });

  it.each([
    ["../outside.jpg"],
    ["media/../../x.jpg"],
    ["/etc/passwd"],
    ["C:/x.jpg"],
    ["media\\x.jpg"],
    ["media//x.jpg"],
    ["./media/x.jpg"],
  ])("keeps a file inside the pack: %s is refused", (file) => {
    expect(issuesOf(pack({ media: [{ file }] }))).toContainEqual({
      path: "media.0.file",
      code: "pack_path",
    });
  });

  it("refuses a status with a future date, and accepts the others", () => {
    const entry = (status: string) =>
      pack({
        entries: [{ collection: "posts", slug: "a", status } as never],
        menus: [],
        settings: {},
      });
    expect(issuesOf(entry("scheduled"))).toEqual([
      { path: "entries.0.status", code: "invalid_value" },
    ]);
    for (const status of ["draft", "review", "published", "archived"])
      expect(issuesOf(entry(status))).toEqual([]);
  });

  it("refuses keys listed twice", () => {
    const base = pack();
    const issues = issuesOf({
      ...base,
      media: [...(base.media ?? []), { file: "media/harbor.jpg" }],
      terms: [...(base.terms ?? []), { taxonomy: "categories", slug: "travel", name: "Again" }],
      entries: [...(base.entries ?? []), { collection: "posts", slug: "hello", status: "draft" }],
      menus: [...(base.menus ?? []), { location: "primary", name: "Other", items: [] }],
      singletons: [...(base.singletons ?? []), { singleton: "footer" }],
    });
    expect(issues).toEqual([
      { path: "media.1.file", code: "duplicate" },
      { path: "terms.2.slug", code: "duplicate" },
      { path: "entries.3.slug", code: "duplicate" },
      { path: "menus.1.location", code: "duplicate" },
      { path: "singletons.1.singleton", code: "duplicate" },
    ]);
  });

  it("allows the same slug in two collections and two taxonomies", () => {
    expect(
      issuesOf(
        pack({
          terms: [
            { taxonomy: "categories", slug: "news", name: "News" },
            { taxonomy: "tags", slug: "news", name: "News" },
          ],
          entries: [
            { collection: "pages", slug: "home", status: "published" },
            { collection: "pages", slug: "about", status: "draft" },
            { collection: "posts", slug: "about", status: "draft" },
          ],
          menus: [],
        }),
      ),
    ).toEqual([]);
  });

  it("names what the pack references and does not hold", () => {
    expect(
      issuesOf(
        pack({
          terms: [{ taxonomy: "categories", slug: "a", name: "A", parent: "missing" }],
          entries: [
            { collection: "pages", slug: "home", status: "published", parent: "nowhere" },
            { collection: "posts", slug: "p", status: "draft", terms: { tags: ["x"] } },
          ],
          menus: [
            {
              location: "primary",
              name: "Main",
              items: [
                {
                  entry: { collection: "pages", slug: "gone" },
                  children: [{ term: { taxonomy: "categories", slug: "gone" } }],
                },
              ],
            },
          ],
          settings: {
            "reading.frontPage": { collection: "pages", slug: "gone" },
            "reading.postsPage": { collection: "pages", slug: "gone" },
            "site.icon": { file: "media/icon.png" },
          },
        }),
      ),
    ).toEqual([
      { path: "terms.0.parent", code: "pack_reference" },
      { path: "entries.0.parent", code: "pack_reference" },
      { path: "entries.1.terms.tags.0", code: "pack_reference" },
      { path: "menus.0.items.0.entry", code: "pack_reference" },
      { path: "menus.0.items.0.children.0.term", code: "pack_reference" },
      { path: "settings.reading.frontPage", code: "pack_reference" },
      { path: "settings.reading.postsPage", code: "pack_reference" },
      { path: "settings.site.icon", code: "pack_reference" },
    ]);
  });

  it("refuses parents in a cycle", () => {
    expect(
      issuesOf(
        pack({
          entries: [
            { collection: "pages", slug: "a", status: "draft", parent: "b" },
            { collection: "pages", slug: "b", status: "draft", parent: "a" },
          ],
          menus: [],
          settings: {},
        }),
      ),
    ).toEqual([
      { path: "entries.0.parent", code: "pack_cycle" },
      { path: "entries.1.parent", code: "pack_cycle" },
    ]);
    expect(
      issuesOf(
        pack({
          terms: [{ taxonomy: "t", slug: "a", name: "A", parent: "a" }],
          entries: [],
          menus: [],
          settings: {},
        }),
      ),
    ).toEqual([{ path: "terms.0.parent", code: "pack_cycle" }]);
  });

  describe("menus", () => {
    const menu = (items: unknown[]) =>
      issuesOf(pack({ menus: [{ location: "primary", name: "Main", items: items as never }] }));

    it("nest one level: a child has no children", () => {
      expect(menu([{ archive: "posts", children: [{ archive: "posts", children: [] }] }])).toEqual([
        { path: "menus.0.items.0.children.0", code: "unrecognized_keys" },
      ]);
    });

    it("point each item at one target", () => {
      expect(menu([{ label: "x" }])).toEqual([{ path: "menus.0.items.0", code: "menu_target" }]);
      expect(menu([{ archive: "posts", url: "https://example.org", label: "x" }])).toEqual([
        { path: "menus.0.items.0", code: "menu_target" },
      ]);
    });

    it("give a custom URL a label, and refuse an unsafe one", () => {
      expect(menu([{ url: "https://example.org" }])).toEqual([
        { path: "menus.0.items.0.label", code: "required" },
      ]);
      expect(menu([{ label: "x", url: "javascript:alert(1)" }])).toEqual([
        { path: "menus.0.items.0.url", code: "invalid_link" },
      ]);
    });

    it("hold the core's number of items, nested ones included", () => {
      const children = Array.from({ length: 99 }, () => ({ archive: "posts" }));
      const items = [
        { archive: "posts", children },
        { archive: "posts", children },
      ];
      expect(menu(items)).toEqual([]);
      expect(menu([...items, { archive: "posts" }])).toEqual([
        { path: "menus.0.items", code: "too_big" },
      ]);
    });
  });

  describe("settings", () => {
    const settings = (value: Record<string, unknown>) =>
      issuesOf(pack({ settings: value as never }));

    it("take the core's list and the theme's settings", () => {
      expect(
        settings({
          "reading.frontPage": "posts",
          "reading.postsPage": null,
          "reading.perPage": 12,
          "site.tagline": "A small site",
          "site.logo": null,
          "site.icon": { file: "media/harbor.jpg" },
          "theme.settings.@acme/theme.hero_image": { file: "media/harbor.jpg" },
        }),
      ).toEqual([]);
    });

    it.each([
      ["siteName"],
      ["defaultLocale"],
      ["media.maxBytes"],
      ["plugins.forms.secret"],
      ["theme.settings.x"],
    ])("refuse %s", (key) => {
      expect(settings({ [key]: "x" })).toEqual([{ path: `settings.${key}`, code: "pack_setting" }]);
    });

    it("check the core's values", () => {
      expect(settings({ "reading.perPage": 0, "site.logo": "id-1" })).toEqual([
        { path: "settings.reading.perPage", code: "too_small" },
        { path: "settings.site.logo", code: "invalid_type" },
      ]);
    });
  });

  it("has fixed limits", () => {
    const entries = Array.from({ length: CONTENT_PACK_LIMITS.entries + 1 }, (_, i) => ({
      collection: "posts",
      slug: `p-${i}`,
      status: "draft" as const,
    }));
    expect(issuesOf(pack({ entries, menus: [], settings: {} }))).toEqual([
      { path: "entries", code: "too_big" },
    ]);
    expect(CONTENT_PACK_LIMITS).toMatchObject({
      bytes: 5 * 1024 * 1024,
      terms: 500,
      media: 200,
      menus: 20,
      menuItems: 200,
      singletons: 100,
    });
  });
});

describe("parsePackEntryLink", () => {
  it("reads entry:<collection>/<slug>", () => {
    expect(parsePackEntryLink("entry:posts/hello-world")).toEqual({
      collection: "posts",
      slug: "hello-world",
    });
  });

  it.each([
    ["https://example.org"],
    ["entry:posts"],
    ["entry:Posts/x"],
    ["entry:posts/a/b"],
    ["/posts/x"],
  ])("is null for %s", (href) => {
    expect(parsePackEntryLink(href)).toBeNull();
  });
});
