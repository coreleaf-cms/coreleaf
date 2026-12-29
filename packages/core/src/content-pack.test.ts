import {
  BlockSchema,
  blockNodeDefinition,
  CollectionSchema,
  type ContentPackInput,
  collectionToEntrySchema,
  createBaseContentRegistry,
  SingletonSchema,
  TaxonomySchema,
  ThemeSettingSchema,
  withoutNulls,
} from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import {
  bindRefs,
  type PackDefinitions,
  type PackPlan,
  resolveContentPack,
} from "./content-pack.ts";

const hero = BlockSchema.parse({
  label: { label: "Hero" },
  attrs: [
    { name: "title", label: "Title", type: "text" },
    { name: "image", label: "Image", type: "media", accept: ["image/*"] },
    { name: "button", label: "Button", type: "url" },
    {
      name: "links",
      label: "Links",
      type: "group",
      multiple: true,
      fields: [
        { name: "label", label: "Label", type: "text" },
        { name: "url", label: "URL", type: "url" },
      ],
    },
  ],
});
const form = BlockSchema.parse({ label: { label: "Form" } });

const content = createBaseContentRegistry();
content.registerNode(blockNodeDefinition("acme", "hero", hero));
content.registerNode(blockNodeDefinition("acme", "form", form));

const posts = CollectionSchema.parse({
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  archive: true,
  supports: { taxonomies: ["categories", "tags"] },
  fields: [
    { name: "title", label: "title", type: "text", required: true },
    { name: "cover", label: "cover", type: "media" },
    { name: "related", label: "related", type: "relation", to: "posts", multiple: true },
    { name: "partner", label: "partner", type: "relation", to: "posts" },
    { name: "topic", label: "topic", type: "term", taxonomy: "tags" },
    {
      name: "details",
      label: "details",
      type: "group",
      fields: [
        { name: "media", label: "media", type: "text" },
        { name: "photo", label: "photo", type: "media" },
      ],
    },
    { name: "body", label: "body", type: "richText" },
  ],
});
const pages = CollectionSchema.parse({
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  frontPage: true,
  supports: { hierarchical: true },
  fields: [
    { name: "title", label: "title", type: "text", required: true },
    { name: "body", label: "body", type: "richText" },
  ],
});
const strict = CollectionSchema.parse({
  slug: "pairs",
  labels: { singular: "Pair", plural: "Pairs" },
  fields: [
    { name: "title", label: "title", type: "text", required: true },
    { name: "other", label: "other", type: "relation", to: "pairs", required: true },
  ],
});

const definitions: PackDefinitions = {
  collections: [posts, pages, strict],
  taxonomies: [
    TaxonomySchema.parse({
      slug: "categories",
      labels: { singular: "C", plural: "Cs" },
      hierarchical: true,
    }),
    TaxonomySchema.parse({ slug: "tags", labels: { singular: "T", plural: "Ts" } }),
  ],
  singletons: [
    SingletonSchema.parse({
      slug: "footer",
      label: "Footer",
      fields: [
        { name: "note", label: "note", type: "text" },
        { name: "badge", label: "badge", type: "media" },
      ],
    }),
  ],
  content,
  blocks: new Map([
    ["acme/hero", { attrs: hero.attrs, loads: false }],
    ["acme/form", { attrs: form.attrs, loads: true }],
  ]),
  theme: {
    name: "blog-theme",
    settings: [
      ThemeSettingSchema.parse({
        name: "hero_image",
        label: "Hero",
        type: "media",
        accept: ["image/*"],
      }),
      ThemeSettingSchema.parse({ name: "cta_url", label: "CTA", type: "url" }),
      ThemeSettingSchema.parse({
        name: "footer_text",
        label: "Footer",
        type: "text",
        maxLength: 20,
      }),
    ],
    menuLocations: ["header", "footer"],
  },
  now: new Date("2026-12-28T12:00:00Z"),
};

const doc = (...content: unknown[]) => ({ type: "doc", version: 1, content });
const paragraph = (text: string, href?: string) => ({
  type: "paragraph",
  content: [
    {
      type: "text",
      text,
      ...(href !== undefined && { marks: [{ type: "link", attrs: { href } }] }),
    },
  ],
});

const pack = (overrides: Partial<ContentPackInput> = {}): ContentPackInput => ({
  version: 1,
  locale: "en",
  media: [
    { file: "media/a.jpg", alt: "A harbor" },
    { file: "media/b.jpg", alt: "Clouds" },
  ],
  terms: [
    { taxonomy: "categories", slug: "child", name: "Child", parent: "root" },
    { taxonomy: "categories", slug: "root", name: "Root" },
    { taxonomy: "tags", slug: "news", name: "News" },
  ],
  entries: [
    {
      collection: "pages",
      slug: "about",
      status: "published",
      parent: "home",
      fields: { title: "About" },
    },
    {
      collection: "pages",
      slug: "home",
      status: "published",
      fields: {
        title: "Home",
        body: doc(
          paragraph("Read the first post", "entry:posts/first"),
          { type: "image", attrs: { media: { file: "media/b.jpg" }, alt: "Clouds" } },
          {
            type: "acme/hero",
            attrs: {
              title: "Hello",
              image: { file: "media/a.jpg", alt: "A harbor" },
              button: "entry:pages/about",
              links: [
                { label: "Out", url: "https://example.org" },
                { label: "In", url: "entry:posts/second" },
              ],
            },
          },
        ),
      },
    },
    {
      collection: "posts",
      slug: "first",
      status: "published",
      publishedAt: "2026-01-05T10:00:00+01:00",
      terms: { categories: ["child"], tags: ["news"] },
      fields: {
        title: "First",
        cover: { file: "media/a.jpg" },
        related: [{ collection: "posts", slug: "second" }],
        topic: "news",
        details: { media: "Oil on paper", photo: { file: "media/b.jpg" } },
      },
    },
    {
      collection: "posts",
      slug: "second",
      status: "draft",
      fields: { title: "Second", partner: { collection: "posts", slug: "first" } },
    },
  ],
  menus: [
    {
      location: "header",
      name: "Main",
      items: [
        { label: "About", entry: { collection: "pages", slug: "about" } },
        {
          label: "Posts",
          archive: "posts",
          children: [
            { term: { taxonomy: "categories", slug: "root" } },
            { label: "Elsewhere", url: "https://example.org" },
          ],
        },
      ],
    },
  ],
  singletons: [{ singleton: "footer", fields: { note: "Hi", badge: { file: "media/a.jpg" } } }],
  settings: {
    "reading.frontPage": { collection: "pages", slug: "home" },
    "reading.perPage": 5,
    "site.logo": { file: "media/b.jpg" },
    "theme.settings.blog-theme.hero_image": { file: "media/a.jpg" },
    "theme.settings.blog-theme.cta_url": "entry:pages/about",
    "theme.settings.blog-theme.footer_text": "Thanks",
  },
  ...overrides,
});

const planOf = (input: unknown): PackPlan => {
  const result = resolveContentPack(input, definitions);
  if (!result.ok) throw new Error(JSON.stringify(result.problems, null, 2));
  return result.plan;
};

const problemsOf = (input: unknown) => {
  const result = resolveContentPack(input, definitions);
  return result.ok ? [] : result.problems.map(({ path, code }) => ({ path: path.join("."), code }));
};

describe("resolveContentPack", () => {
  it("orders terms and entries parents first, keeping the pack's order otherwise", () => {
    const plan = planOf(pack());
    expect(plan.terms.map((t) => t.slug)).toEqual(["root", "child", "news"]);
    expect(plan.entries.map((e) => e.slug)).toEqual(["home", "about", "first", "second"]);
    expect(plan.media).toEqual([
      { file: "media/a.jpg", alt: "A harbor" },
      { file: "media/b.jpg", alt: "Clouds" },
    ]);
  });

  it("finds every reference by the field's type, and leaves for later those to entries", () => {
    const plan = planOf(pack());
    const first = plan.entries.find((e) => e.slug === "first");
    expect(first).toMatchObject({
      publishedAt: "2026-01-05T09:00:00.000Z",
      terms: { categories: ["child"], tags: ["news"] },
      later: ["related"],
    });
    expect(first?.refs).toEqual([
      { path: ["cover"], target: { kind: "media", file: "media/a.jpg" } },
      { path: ["related", 0], target: { kind: "entry", collection: "posts", slug: "second" } },
      { path: ["topic"], target: { kind: "term", taxonomy: "tags", slug: "news" } },
      { path: ["details", "photo"], target: { kind: "media", file: "media/b.jpg" } },
    ]);
  });

  it("finds links, images and block attrs inside rich text", () => {
    const home = planOf(pack()).entries.find((e) => e.slug === "home");
    expect(home?.later).toEqual(["body"]);
    expect(home?.refs).toEqual([
      {
        path: ["body", "content", 0, "content", 0, "marks", 0, "attrs", "href"],
        target: { kind: "link", collection: "posts", slug: "first" },
      },
      {
        path: ["body", "content", 1, "attrs", "media"],
        target: { kind: "media", file: "media/b.jpg" },
      },
      {
        path: ["body", "content", 2, "attrs", "image", "media"],
        target: { kind: "media", file: "media/a.jpg" },
      },
      {
        path: ["body", "content", 2, "attrs", "button"],
        target: { kind: "link", collection: "pages", slug: "about" },
      },
      {
        path: ["body", "content", 2, "attrs", "links", 1, "url"],
        target: { kind: "link", collection: "posts", slug: "second" },
      },
    ]);
  });

  it("binds references into values the core accepts", () => {
    const home = planOf(pack()).entries.find((e) => e.slug === "home");
    if (home === undefined) throw new Error("no home");
    const ids: Record<string, string> = { "media/a.jpg": "m-a", "media/b.jpg": "m-b" };
    const bound = bindRefs(home.values, home.refs, (target) =>
      target.kind === "media" ? ids[target.file] : target.kind === "link" ? `/${target.slug}` : "x",
    );
    const body = bound["body"] as {
      content: {
        attrs?: Record<string, unknown>;
        content?: { marks?: { attrs: { href: string } }[] }[];
      }[];
    };
    expect(body.content[0]?.content?.[0]?.marks?.[0]?.attrs.href).toBe("/first");
    expect(body.content[1]?.attrs?.["media"]).toBe("m-b");
    expect(body.content[2]?.attrs).toEqual({
      title: "Hello",
      image: { media: "m-a", alt: "A harbor" },
      button: "/about",
      links: [
        { label: "Out", url: "https://example.org" },
        { label: "In", url: "/second" },
      ],
    });
    const schema = collectionToEntrySchema(pages, {
      mode: "publish",
      document: content.documentSchema,
      publishDocument: content.publishDocumentSchema,
    });
    expect(schema.safeParse(withoutNulls(bound)).success).toBe(true);
    // The pack's own values are left as they were.
    expect(JSON.stringify(home.values)).toContain("entry:posts/first");
  });

  it("plans menus, singletons and settings with their references", () => {
    const plan = planOf(pack());
    expect(plan.menus[0]?.items[1]).toEqual({
      label: "Posts",
      target: { kind: "archive", collection: "posts" },
      children: [
        { label: "", target: { kind: "term", taxonomy: "categories", slug: "root" }, children: [] },
        { label: "Elsewhere", target: { kind: "url", url: "https://example.org" }, children: [] },
      ],
    });
    expect(plan.singletons[0]?.refs).toEqual([
      { path: ["badge"], target: { kind: "media", file: "media/a.jpg" } },
    ]);
    expect(plan.settings.map(({ key, refs }) => [key, refs.map((r) => r.target.kind)])).toEqual([
      ["reading.frontPage", ["entry"]],
      ["reading.perPage", []],
      ["site.logo", ["media"]],
      ["theme.settings.blog-theme.hero_image", ["media"]],
      ["theme.settings.blog-theme.cta_url", ["link"]],
      ["theme.settings.blog-theme.footer_text", []],
    ]);
  });

  it("accepts two published entries with a required relation to each other", () => {
    expect(
      problemsOf(
        pack({
          entries: [
            {
              collection: "pairs",
              slug: "a",
              status: "published",
              fields: { title: "A", other: { collection: "pairs", slug: "b" } },
            },
            {
              collection: "pairs",
              slug: "b",
              status: "published",
              fields: { title: "B", other: { collection: "pairs", slug: "a" } },
            },
          ],
          menus: [],
          settings: {},
        }),
      ),
    ).toEqual([]);
  });

  it("keeps a group's subfield named media as text", () => {
    const first = planOf(pack()).entries.find((e) => e.slug === "first");
    expect(first?.values["details"]).toEqual({
      media: "Oil on paper",
      photo: { file: "media/b.jpg" },
    });
  });

  it("checks required fields of published entries with the core's rules, at the pack's paths", () => {
    const entries = (status: "draft" | "published") =>
      pack({
        entries: [
          { collection: "posts", slug: "x", status, fields: { cover: { file: "media/a.jpg" } } },
        ],
        menus: [],
        settings: {},
      });
    expect(problemsOf(entries("draft"))).toEqual([]);
    expect(problemsOf(entries("published"))).toEqual([
      { path: "entries.0.fields.title", code: "required" },
    ]);
    expect(
      problemsOf(
        pack({
          entries: [
            {
              collection: "posts",
              slug: "x",
              status: "published",
              fields: {
                title: "X",
                body: doc({ type: "image", attrs: { media: { file: "media/a.jpg" }, alt: null } }),
              },
            },
          ],
          menus: [],
          settings: {},
        }),
      ),
    ).toEqual([{ path: "entries.0.fields.body.content.0.attrs.alt", code: "alt_required" }]);
  });

  it("names what the site does not have", () => {
    expect(
      problemsOf(
        pack({
          terms: [
            { taxonomy: "colors", slug: "red", name: "Red" },
            { taxonomy: "tags", slug: "a", name: "A" },
            { taxonomy: "tags", slug: "b", name: "B", parent: "a" },
          ],
          entries: [
            { collection: "events", slug: "e", status: "draft" },
            {
              collection: "posts",
              slug: "p",
              status: "draft",
              parent: null,
              terms: { colors: [] },
              fields: { title: "P", color: "red" },
            },
            { collection: "posts", slug: "q", status: "draft", parent: "p" },
          ],
          menus: [{ location: "sidebar", name: "Side", items: [{ archive: "pages" }] }],
          singletons: [{ singleton: "header" }],
          settings: {
            "theme.settings.other-theme.hero_image": null,
            "theme.settings.blog-theme.missing": "x",
          },
        }),
      ),
    ).toEqual([
      { path: "terms.0.taxonomy", code: "pack_unknown" },
      { path: "terms.2.parent", code: "pack_not_hierarchical" },
      { path: "entries.0.collection", code: "pack_unknown" },
      { path: "entries.1.terms.colors", code: "pack_unknown" },
      { path: "entries.1.fields.color", code: "pack_unknown" },
      { path: "entries.2.parent", code: "pack_not_hierarchical" },
      { path: "menus.0.location", code: "pack_unknown" },
      { path: "menus.0.items.0.archive", code: "pack_unknown" },
      { path: "singletons.0.singleton", code: "pack_unknown" },
      { path: "settings.theme.settings.other-theme.hero_image", code: "pack_setting" },
      { path: "settings.theme.settings.blog-theme.missing", code: "pack_unknown" },
    ]);
  });

  it("refuses references that are not the pack's, or not in the field's form", () => {
    expect(
      problemsOf(
        pack({
          entries: [
            {
              collection: "posts",
              slug: "p",
              status: "draft",
              fields: {
                title: "P",
                cover: "0190a3c4-0000-7000-8000-000000000001",
                related: [{ collection: "pages", slug: "home" }],
                partner: { collection: "posts", slug: "gone" },
                topic: "gone",
                details: { photo: { file: "media/none.jpg" } },
                body: doc(paragraph("x", "entry:posts/gone"), paragraph("y", "entry:Posts")),
              },
            },
            { collection: "pages", slug: "home", status: "draft", fields: { title: "Home" } },
          ],
          menus: [],
          settings: { "reading.frontPage": { collection: "posts", slug: "p" } },
        }),
      ),
    ).toEqual([
      { path: "entries.0.fields.cover", code: "pack_reference" },
      { path: "entries.0.fields.related.0", code: "pack_reference" },
      { path: "entries.0.fields.partner", code: "pack_reference" },
      { path: "entries.0.fields.topic", code: "pack_reference" },
      { path: "entries.0.fields.details.photo", code: "pack_reference" },
      {
        path: "entries.0.fields.body.content.0.content.0.marks.0.attrs.href",
        code: "pack_reference",
      },
      {
        path: "entries.0.fields.body.content.1.content.0.marks.0.attrs.href",
        code: "pack_reference",
      },
      { path: "settings.reading.frontPage", code: "pack_reference" },
    ]);
  });

  it("refuses a block that loads data, naming it and its entry", () => {
    expect(
      problemsOf(
        pack({
          entries: [
            {
              collection: "posts",
              slug: "p",
              status: "draft",
              fields: { title: "P", body: doc({ type: "acme/form", attrs: {} }) },
            },
          ],
          menus: [],
          settings: {},
        }),
      ),
    ).toEqual([{ path: "entries.0.fields.body.content.0.type", code: "pack_block_load" }]);
  });

  it("refuses a date in the future and theme settings the theme refuses", () => {
    expect(
      problemsOf(
        pack({
          entries: [
            {
              collection: "posts",
              slug: "p",
              status: "published",
              publishedAt: "2027-01-01T00:00:00Z",
              fields: { title: "P" },
            },
          ],
          menus: [],
          settings: {
            "theme.settings.blog-theme.footer_text": "Far too long for this setting",
            "theme.settings.blog-theme.cta_url": "javascript:alert(1)",
          },
        }),
      ),
    ).toEqual([
      { path: "entries.0.publishedAt", code: "pack_future_date" },
      { path: "settings.theme.settings.blog-theme.footer_text", code: "too_big" },
      { path: "settings.theme.settings.blog-theme.cta_url", code: "url_invalid" },
    ]);
  });

  it("reports the schema's problems first, and nothing else", () => {
    expect(problemsOf({ version: 1, locale: "en", entries: [{ collection: "posts" }] })).toEqual([
      { path: "entries.0.slug", code: "required" },
      { path: "entries.0.status", code: "required" },
    ]);
  });
});
