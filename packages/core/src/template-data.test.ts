import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertMedia, publicTermsByIds, sessionOf, uuidv7 } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import { q } from "@coreleaf/plugin-kit";
import type { CollectionInput, SingletonInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService, type Entry } from "./entries.ts";
import { createMenusService, type MenusService } from "./menus.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createSingletonsService } from "./singletons.ts";
import {
  createTemplateData,
  type PublicEntryShape,
  type TemplateData,
  TemplateQueryError,
} from "./template-data.ts";
import { createTermsService, type TermsService } from "./terms.ts";

// Counts the term lookups of a page; they still run.
vi.mock("@coreleaf/db", async (original) => {
  const db = await original<typeof import("@coreleaf/db")>();
  return { ...db, publicTermsByIds: vi.fn(db.publicTermsByIds) };
});

const title = { name: "title", label: "Title", type: "text", required: true } as const;
const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [
    title,
    { name: "cover", label: "Cover", type: "media" },
    { name: "body", label: "Body", type: "richText" },
    { name: "related", label: "Related", type: "relation", to: "posts" },
    { name: "more", label: "More", type: "relation", to: "posts", multiple: true },
    { name: "mood", label: "Mood", type: "term", taxonomy: "moods" },
  ],
  routing: { pattern: "/blog/:slug" },
  supports: { taxonomies: ["tags"] },
};
const pages: CollectionInput = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [title],
  routing: { pattern: "/:path" },
  supports: { hierarchical: true },
};
const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
const moods: TaxonomyInput = {
  slug: "moods",
  labels: { singular: "Mood", plural: "Moods" },
  routing: false,
};
const footer: SingletonInput = {
  slug: "footer",
  label: "Footer",
  fields: [
    { name: "logo", label: "Logo", type: "media" },
    { name: "note", label: "Note", type: "richText" },
  ],
};
const system = { actor: SYSTEM_ACTOR };

const image = (media: string) => ({
  type: "doc",
  version: 1,
  content: [{ type: "image", attrs: { media, alt: "" } }],
});

describe.each(testDialects())("template data on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let entries: EntriesService;
  let terms: TermsService;
  let menus: MenusService;
  let data: TemplateData;
  let clock: number;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [posts, pages],
      taxonomies: [tags, moods],
      singletons: [footer],
      snapshotDirectory: mkdtempSync(join(tmpdir(), "cms-template-data-")),
    });
    // Each write a second later, so publication dates sort the entries.
    clock = Date.parse("2026-12-01T00:00:00.000Z");
    const now = () => {
      clock += 1000;
      return new Date(clock);
    };
    entries = createEntriesService({ database: test.database, registry, now });
    terms = createTermsService({ database: test.database, registry });
    menus = createMenusService({ database: test.database, registry });
    const singletons = createSingletonsService({ database: test.database, registry });
    data = createTemplateData({
      database: test.database,
      registry,
      entries,
      singletons,
      terms,
      menus,
      media: {
        publicOf: (media) => ({
          id: media.id,
          url: `/media/${media.storageKey}`,
          mime: media.mime,
          width: media.width,
          height: media.height,
          alt: media.alt,
          variants: [],
        }),
      },
      respond: async (entry: Entry): Promise<PublicEntryShape> => ({ ...entry }),
      locale: async () => "en",
    });
  });
  afterEach(async () => {
    await test.dispose();
  });

  async function addMedia(): Promise<string> {
    const id = uuidv7();
    const at = new Date().toISOString();
    await insertMedia(sessionOf(test.database), {
      id,
      storageKey: `${id}.png`,
      filename: "a.png",
      mime: "image/png",
      size: 1,
      width: 10,
      height: 10,
      alt: null,
      checksum: null,
      storage: "local",
      variants: null,
      variantsRecipe: null,
      createdBy: null,
      createdAt: at,
      updatedAt: at,
    });
    return id;
  }

  const post = (
    name: string,
    values: Record<string, unknown> = {},
    status: "published" | "draft" = "published",
    termIds: string[] = [],
  ) =>
    entries.create(
      "posts",
      { values: { title: name, ...values }, status, terms: { tags: termIds } },
      system,
    );
  const run = (queries: Parameters<TemplateData["run"]>[0], page: number | null = null) =>
    data.run(queries, { where: "template", page });
  const titles = (value: unknown) =>
    (value as PublicEntryShape[]).map((entry) => entry.values["title"]);

  it("lists published entries only, newest first, by title, or by terms' slugs", async () => {
    const news = await terms.create("tags", { name: "News" }, system);
    const events = await terms.create("tags", { name: "Events" }, system);
    await post("Bravo", {}, "published", [news.id]);
    await post("alpha", {}, "published", [events.id]);
    await post("Draft", {}, "draft", [news.id]);
    const gone = await post("Gone", {}, "published", [news.id]);
    await entries.trash("posts", gone.id, system);
    await post("Charlie");

    const result = await run({
      newest: q.entries("posts"),
      byTitle: q.entries("posts", { order: { by: "title", direction: "asc" } }),
      tagged: q.entries("posts", { terms: { tags: ["news", "events"] } }),
      news: q.entries("posts", { terms: { tags: ["news"] } }),
      none: q.entries("posts", { terms: { tags: ["missing"] } }),
      two: q.entries("posts", { limit: 2 }),
    });
    expect(titles(result.data["newest"])).toEqual(["Charlie", "alpha", "Bravo"]);
    expect(titles(result.data["byTitle"])).toEqual(["alpha", "Bravo", "Charlie"]);
    expect(titles(result.data["tagged"])).toEqual(["alpha", "Bravo"]);
    expect(titles(result.data["news"])).toEqual(["Bravo"]);
    expect(result.data["none"]).toEqual([]);
    expect(titles(result.data["two"])).toEqual(["Charlie", "alpha"]);
    expect(result.tags).toEqual(["collection:posts"]);
    expect(result.notices).toEqual([]);
  });

  it("filters a template query against the collection before counting and paginating", async () => {
    await registry.collections.create(
      {
        slug: "query-fixture",
        labels: { singular: "Fixture", plural: "Fixtures" },
        fields: [
          { name: "title", label: "Title", type: "text" },
          { name: "score", label: "Score", type: "number", filterable: true },
        ],
      },
      system,
    );
    await entries.create(
      "query-fixture",
      { values: { title: "Match", score: 10 }, status: "published" },
      system,
    );
    await entries.create(
      "query-fixture",
      { values: { title: "Other", score: 1 }, status: "published" },
      system,
    );
    await entries.create("query-fixture", { values: { title: "Draft", score: 20 } }, system);
    const result = await run(
      {
        filtered: q.entries("query-fixture", {
          filters: { "filter.score.min": "5" },
          paginate: true,
        }),
      },
      1,
    );
    expect(result.data["filtered"]).toMatchObject({
      total: 1,
      pages: 1,
      items: [{ values: { title: "Match" } }],
    });
    // The theme was checked without the site's collections: a filter it does not offer is a notice.
    const invalid = await run({
      invalid: q.entries("query-fixture", { filters: { "filter.title": "x" } }),
    });
    expect(invalid.data["invalid"]).toEqual([]);
    expect(invalid.notices).toMatchObject([
      { code: "filter_unavailable", query: "template.invalid" },
    ]);
  });

  it("lists the entries related to the page's entry, or to one by slug or id (ADR 0027)", async () => {
    const lion = await post("Lion");
    const bear = await post("Bear");
    await post("Both", { more: [lion.id, bear.id] });
    await post("Lion only", { more: [lion.id] });
    await post("Single", { related: bear.id });
    await post("Hidden", { more: [lion.id] }, "draft");
    const page = { id: lion.id, collection: "posts" };
    const result = await data.run(
      {
        ofPage: q.entries("posts", {
          related: [{ field: "more", to: "page" }],
          order: { by: "title", direction: "asc" },
        }),
        bySlug: q.entries("posts", { related: [{ field: "more", to: { slug: "bear" } }] }),
        single: q.entries("posts", { related: [{ field: "related", to: { id: bear.id } }] }),
        both: q.entries("posts", {
          related: [
            { field: "more", to: "page" },
            { field: "more", to: { slug: "bear" } },
          ],
        }),
        missing: q.entries("posts", { related: [{ field: "more", to: { slug: "nobody" } }] }),
      },
      { where: "template", page: null, entry: page },
    );
    expect(titles(result.data["ofPage"])).toEqual(["Both", "Lion only"]);
    expect(titles(result.data["bySlug"])).toEqual(["Both"]);
    expect(titles(result.data["single"])).toEqual(["Single"]);
    expect(titles(result.data["both"])).toEqual(["Both"]);
    expect(result.data["missing"]).toEqual([]);
    expect(result.notices).toEqual([]);

    // A listing shows no entry, and an entry of another collection is not the field's target.
    const listing = await run({
      ofPage: q.entries("posts", { related: [{ field: "more", to: "page" }] }),
    });
    expect(listing.data["ofPage"]).toEqual([]);
    const other = await data.run(
      { ofPage: q.entries("posts", { related: [{ field: "more", to: "page" }] }) },
      { where: "template", page: null, entry: { id: lion.id, collection: "pages" } },
    );
    expect(other.data["ofPage"]).toEqual([]);

    // Not a relation field: nothing, and a notice.
    const wrong = await run({
      wrong: q.entries("posts", { related: [{ field: "cover", to: { id: lion.id } }] }),
    });
    expect(wrong.data["wrong"]).toEqual([]);
    expect(wrong.notices).toMatchObject([{ code: "filter_unavailable", query: "template.wrong" }]);
  });

  it("paginates the query that owns ?page, and runs it as its first page otherwise", async () => {
    for (const name of ["a", "b", "c", "d", "e"]) await post(name);
    const queries = { listing: q.entries("posts", { limit: 2, paginate: true }) };

    const owned = await run(queries, 3);
    expect(owned.data["listing"]).toMatchObject({ page: 3, pages: 3, total: 5 });
    expect(titles((owned.data["listing"] as { items: unknown }).items)).toEqual(["a"]);
    expect(owned.paginated).toEqual({ query: "template.listing", pages: 3 });

    const notOwned = await run(queries, null);
    expect(notOwned.data["listing"]).toMatchObject({ page: 1, pages: 3, total: 5 });
    expect(notOwned.paginated).toBeNull();
  });

  it("cuts a limit past 100 and falls back to the default order, each with a notice", async () => {
    await post("a");
    const result = await run({
      big: q.entries("posts", { limit: 150 }),
      position: q.entries("posts", { order: { by: "position", direction: "asc" } }),
      pageOrder: q.entries("pages", { order: { by: "position", direction: "asc" } }),
    });
    expect(titles(result.data["big"])).toEqual(["a"]);
    expect(result.notices.map(({ code, query }) => ({ code, query }))).toEqual([
      { code: "limit_cut", query: "template.big" },
      { code: "order_unavailable", query: "template.position" },
    ]);
  });

  it("refuses more than ten queries: a template error, never a page with missing data", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 11 }, (_, i) => [`q${i}`, q.terms("tags")]),
    );
    await expect(run(many)).rejects.toBeInstanceOf(TemplateQueryError);
  });

  it("finds an entry by slug or id, never a draft nor the trash, and expands its relations", async () => {
    const first = await post("First");
    const hidden = await post("Hidden", {}, "draft");
    const second = await post("Second", {
      related: first.id,
      more: [hidden.id, first.id],
    });
    const trashed = await post("Trashed");
    await entries.trash("posts", trashed.id, system);

    const result = await run({
      bySlug: q.entry("posts", { slug: second.slug }, { expand: ["related", "more", "title"] }),
      byId: q.entry("posts", { id: first.id }),
      draft: q.entry("posts", { id: hidden.id }),
      trash: q.entry("posts", { slug: trashed.slug }),
      unknown: q.entry("ghosts", { slug: "x" }),
    });
    const bySlug = result.data["bySlug"] as PublicEntryShape & {
      expanded: Record<string, unknown>;
    };
    expect(bySlug.id).toBe(second.id);
    // Beside `values`, never inside it; a draft is left out; not a relation is null.
    expect(bySlug.values["related"]).toBe(first.id);
    expect((bySlug.expanded["related"] as PublicEntryShape).id).toBe(first.id);
    expect((bySlug.expanded["more"] as PublicEntryShape[]).map(({ id }) => id)).toEqual([first.id]);
    expect(bySlug.expanded["title"]).toBeNull();
    // Expanded entries are not expanded in turn.
    expect(bySlug.expanded["related"]).not.toHaveProperty("expanded");
    expect((result.data["byId"] as PublicEntryShape).id).toBe(first.id);
    expect(result.data["draft"]).toBeNull();
    expect(result.data["trash"]).toBeNull();
    expect(result.data["unknown"]).toBeNull();
    expect(result.tags).toEqual(
      [
        `entry:${second.id}`,
        `entry:${first.id}`,
        // A missing entry: publishing one later changes the page.
        "collection:ghosts",
        "collection:posts",
      ].sort(),
    );
  });

  it("expands every relation of the route's entry in one query, published targets only, with their tags", async () => {
    const first = await post("First");
    const hidden = await post("Hidden", {}, "draft");
    const third = await post("Third");
    const route = await post("Route", { related: first.id, more: [hidden.id, third.id, first.id] });
    const plain = await entries.create(
      "pages",
      { values: { title: "Plain" }, status: "published" },
      system,
    );

    const list = vi.spyOn(entries, "list");
    const { entry, tags } = await data.expandRoute(route);
    // Both fields point to posts: one query for the two.
    expect(list).toHaveBeenCalledTimes(1);
    const expanded = (entry as PublicEntryShape & { expanded: Record<string, unknown> }).expanded;
    expect((expanded["related"] as PublicEntryShape).id).toBe(first.id);
    expect((expanded["more"] as PublicEntryShape[]).map(({ id }) => id)).toEqual([
      third.id,
      first.id,
    ]);
    expect(tags).toEqual([`entry:${first.id}`, `entry:${third.id}`].sort());

    // A collection without relation nor term fields: no query, empty expansions.
    list.mockClear();
    vi.mocked(publicTermsByIds).mockClear();
    expect(await data.expandRoute(plain)).toEqual({
      entry: expect.objectContaining({
        id: plain.id,
        expanded: {},
        expandedTerms: {},
        assignedTerms: {},
      }),
      tags: [],
    });
    expect(list).not.toHaveBeenCalled();
    expect(publicTermsByIds).not.toHaveBeenCalled();
  });

  it("expands term fields and assigned terms in one query, with their page when they have one", async () => {
    const news = await terms.create("tags", { name: "News" }, system);
    const tips = await terms.create("tags", { name: "Tips" }, system);
    const calm = await terms.create("moods", { name: "Calm" }, system);
    const entry = await entries.create(
      "posts",
      {
        values: { title: "Tagged", mood: calm.id },
        terms: { tags: [tips.id, news.id] },
        status: "published",
      },
      system,
    );
    vi.mocked(publicTermsByIds).mockClear();
    const { entry: routed, tags: found } = await data.expandRoute(entry);
    expect(publicTermsByIds).toHaveBeenCalledTimes(1);
    const shape = routed as PublicEntryShape & {
      expandedTerms: Record<string, unknown>;
      assignedTerms: Record<string, unknown>;
    };
    // A taxonomy without routing: no page.
    expect(shape.expandedTerms["mood"]).toEqual({
      id: calm.id,
      name: "Calm",
      slug: "calm",
      route: null,
    });
    // In the entry's order, each linked to its page.
    expect(shape.assignedTerms).toEqual({
      tags: [
        { id: tips.id, name: "Tips", slug: "tips", route: { path: "/tags/tips" } },
        { id: news.id, name: "News", slug: "news", route: { path: "/tags/news" } },
      ],
    });
    expect(found).toEqual([`term:${calm.id}`, `term:${news.id}`, `term:${tips.id}`].sort());
  });

  it("gives singletons, terms and menus, and nothing for definitions that do not exist", async () => {
    const news = await terms.create("tags", { name: "News" }, system);
    const menu = await menus.create({ name: "Main" }, system);
    await menus.setLocations({ header: menu.id }, system);

    const result = await run({
      footer: q.singleton("footer"),
      missingSingleton: q.singleton("sidebar"),
      tags: q.terms("tags"),
      missingTaxonomy: q.terms("colors"),
      header: q.menu("header"),
      unassigned: q.menu("footer"),
      missingCollection: q.entries("ghosts", { paginate: true }),
    });
    expect(result.data["footer"]).toMatchObject({ slug: "footer", exists: false });
    expect(result.data["missingSingleton"]).toBeNull();
    expect((result.data["tags"] as { id: string }[]).map(({ id }) => id)).toEqual([news.id]);
    expect(result.data["missingTaxonomy"]).toEqual([]);
    expect(result.data["header"]).toEqual({ id: menu.id, name: "Main", items: [] });
    expect(result.data["unassigned"]).toBeNull();
    expect(result.data["missingCollection"]).toEqual({ items: [], page: 1, pages: 1, total: 0 });
    expect(result.tags).toEqual(
      [
        "collection:ghosts",
        `menu:${menu.id}`,
        "menu-location:header",
        "menu-location:footer",
        "singleton:footer",
        "singleton:sidebar",
        "taxonomy:colors",
        "taxonomy:tags",
      ].sort(),
    );
  });

  it("gathers the media of media fields, rich text, singletons and expanded entries, and resolves them in one query", async () => {
    const [cover, inBody, inRelated, logo, inNote] = [
      await addMedia(),
      await addMedia(),
      await addMedia(),
      await addMedia(),
      await addMedia(),
    ];
    const related = await post("Related", { cover: inRelated });
    await post("Main", { cover, body: image(inBody), related: related.id });
    await createSingletonsService({ database: test.database, registry }).update(
      "footer",
      { values: { logo, note: image(inNote) } },
      system,
    );

    const result = await run({
      latest: q.entries("posts", { limit: 1, expand: ["related"] }),
      footer: q.singleton("footer"),
    });
    expect(result.media.sort()).toEqual([cover, inBody, inRelated, logo, inNote].sort());

    const missing = uuidv7();
    const resolved = await data.resolveMedia([cover, missing, "not-a-uuid"]);
    expect([...resolved.keys()]).toEqual([cover]);
    expect(resolved.get(cover)).toMatchObject({ id: cover, url: `/media/${cover}.png` });
  });
});
