import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { insertMedia, publicTermsByIds, sessionOf, uuidv7 } from "@coreleaf/db";
import { createBaseContentRegistry } from "@coreleaf/schema";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { anonymous, bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";
import { writeTestTheme } from "./fixture-theme.ts";
import type { RenderedPage } from "./pipeline.ts";

// Counts the term lookups of a page; they still run.
vi.mock("@coreleaf/db", async (original) => {
  const db = await original<typeof import("@coreleaf/db")>();
  return { ...db, publicTermsByIds: vi.fn(db.publicTermsByIds) };
});

/**
 * Template data on the public site (ADR 0027, phase 3 task 3b): the layout's
 * and the template's queries, who owns `?page`, the media of a page in one
 * query, `richText` and `media(id)`, and the tags of a whole page.
 */

const system = { actor: SYSTEM_ACTOR };

/** A list of titles, as Liquid writes it. */
const TITLES = (items: string) =>
  `<ul>{% for item in ${items} %}<li>{{ item.title }}</li>{% endfor %}</ul>`;

/**
 * A Liquid theme's files (ADR 0058): `index` and `404`, and `templates`, by
 * name, with their data blocks; `layout`, when given, is `layout.liquid`.
 */
function liquidTheme(
  templates: Record<string, string>,
  layout: string | null = null,
): Record<string, string> {
  const files: Record<string, string> = {
    "templates/index.liquid": `<main data-template="index">{% if listing %}${TITLES("listing.items")}{% endif %}</main>`,
    "templates/404.liquid": '<main data-template="404"></main>',
  };
  for (const [name, source] of Object.entries(templates)) {
    files[`templates/${name}.liquid`] = source;
  }
  if (layout !== null) files["layout.liquid"] = layout;
  return files;
}

/** A data block's JSON, first in a template. */
const data = (queries: Record<string, unknown>) =>
  `{%- data -%}${JSON.stringify(queries)}{%- enddata -%}`;

async function site(
  files: Record<string, string>,
  options: { menu?: boolean; onRendered?: (page: RenderedPage) => void } = {},
): Promise<Server> {
  const folder = testFolder();
  const theme = writeTestTheme(join(folder, "theme"), {
    templates: [],
    files,
    ...(options.menu === true && { menuLocations: { header: "Header" } }),
  });
  const file = join(folder, "cms.config.ts");
  writeFileSync(
    file,
    `export default ${JSON.stringify({ themes: ["./theme"], settings: { "theme.active": theme } })};\n`,
  );
  // A node the core has no component for: its blocks are counted, not rendered.
  const content = createBaseContentRegistry();
  content.registerNode({ name: "callout", group: "block", content: "inline*" });
  return bootTestServer(
    { CMS_SITE_DIR: folder },
    { content, ...(options.onRendered !== undefined && { onRendered: options.onRendered }) },
  );
}

async function visit(server: Server, path: string) {
  const res = await server.app.request(path);
  return { status: res.status, location: res.headers.get("location"), html: await res.text() };
}

let day = 0;
/** A published post, each a day after the last: entries of the same millisecond have no creation order. */
const post = (server: Server, title: string, values: Record<string, unknown> = {}) => {
  day += 1;
  const publishedAt = new Date(Date.UTC(2026, 0, day)).toISOString();
  return server.entries.create(
    "posts",
    { values: { title, ...values }, status: "published", publishedAt },
    system,
  );
};

describe("?page has one owner", () => {
  it("on a listing route, the listing: a paginated query shows its first page and never makes a 404", async () => {
    const server = await site(
      liquidTheme({
        home: `${data({ side: { entries: "posts", limit: 2, paginate: true } })}<main data-template="home">${TITLES("listing.items")}<aside>${TITLES("side.items")}side {{ side.page }}/{{ side.pages }}</aside></main>`,
      }),
    );
    await server.settings.update({ "reading.perPage": 1 }, system);
    for (const title of ["a", "b", "c", "d", "e"]) await post(server, title);

    // Five pages of the posts' index; the side query has three.
    const third = await visit(server, "/?page=3");
    expect(third.status).toBe(200);
    expect(third.html).toContain('<main data-template="home"><ul><li>c</li></ul>');
    expect(third.html).toContain("side 1/3");
    expect((await visit(server, "/?page=5")).status).toBe(200);
    expect((await visit(server, "/?page=6")).status).toBe(404);
    expect(server.pageNotices.entries()).toContainEqual(
      expect.objectContaining({ code: "paginate_ignored", subject: "home" }),
    );
  });

  it("on a static front page, the paginated query: its ?page rules, and past its end is a 404", async () => {
    const rendered: RenderedPage[] = [];
    const server = await site(
      liquidTheme({
        "front-page": `${data({ list: { entries: "posts", limit: 2, paginate: true }, pages: { entries: "pages", limit: 1 } })}<main data-template="front-page">${TITLES("list.items")}page {{ list.page }}/{{ list.pages }}</main>`,
      }),
      { onRendered: (page) => rendered.push(page) },
    );
    for (const title of ["a", "b", "c", "d", "e"]) await post(server, title);
    const home = await server.entries.create(
      "pages",
      { values: { title: "Home" }, status: "published" },
      system,
    );
    await server.settings.update({ "reading.frontPage": home.id }, system);

    const second = await visit(server, "/?page=2");
    expect(second.status).toBe(200);
    expect(second.html).toContain("<li>c</li><li>b</li></ul>page 2/3");
    expect((await visit(server, "/?page=3")).html).toContain("<li>a</li></ul>page 3/3");
    expect((await visit(server, "/?page=4")).status).toBe(404);
    expect((await visit(server, "/?page=x")).status).toBe(404);
    expect(await visit(server, "/?page=1&utm_source=mail")).toMatchObject({
      status: 301,
      location: "http://localhost:3000/?utm_source=mail",
    });
    // A page without a paginated query ignores ?page, as before.
    expect((await visit(server, `/${home.slug}`)).status).toBe(301);

    // Only the 200s reach the cache, by key: the page its owner read, never another parameter.
    expect(rendered.map(({ key }) => key)).toEqual(["en /?page=2", "en /?page=3"]);
    expect(rendered[0]?.tags).toEqual(
      expect.arrayContaining([`entry:${home.id}`, "collection:posts", "collection:pages"]),
    );
  });
});

describe("the route's own tags", () => {
  it("a term's page carries every collection its taxonomy classifies: a new post in the category changes it", async () => {
    const rendered: RenderedPage[] = [];
    const server = await site(liquidTheme({}), { onRendered: (page) => rendered.push(page) });
    const admin = await signInAdmin(server);
    const news = await admin.request<{ id: string; slug: string }>(
      "POST",
      "/api/taxonomies/categories/terms",
      { name: "News" },
    );
    const visitNews = async () => {
      const page = await visit(server, `/categories/${news.body.slug}`);
      expect(page.status).toBe(200);
      return { html: page.html, tags: rendered.at(-1)?.tags ?? [] };
    };
    const before = await visitNews();
    expect(before.html).not.toContain("<li>");
    // The bundled seo plugin writes in every page's head (ADR 0048): its tag too.
    const seo = "plugin:@coreleaf/plugin-seo";
    expect(before.tags).toEqual(
      [`term:${news.body.id}`, "collection:posts", seo, "settings"].sort(),
    );

    // Publishing a post in the category: it was on no page, but its collection's tag is.
    await server.entries.create(
      "posts",
      { values: { title: "Fresh" }, terms: { categories: [news.body.id] }, status: "published" },
      system,
    );
    const after = await visitNews();
    expect(after.html).toContain("<li>Fresh</li>");
    expect(after.tags).toEqual(before.tags);
  });
});

describe("a page's data", () => {
  async function addMedia(server: Server): Promise<string> {
    const id = uuidv7();
    const at = new Date().toISOString();
    await insertMedia(sessionOf(server.database), {
      id,
      storageKey: `${id}.png`,
      filename: "a.png",
      mime: "image/png",
      size: 1,
      width: 800,
      height: 600,
      alt: "An image",
      checksum: null,
      storage: "local",
      variantsRecipe: null,
      variants: null,
      createdBy: null,
      createdAt: at,
      updatedAt: at,
    });
    return id;
  }

  it("gives the tags of a whole page: layout with a menu and a singleton, template with a paginated query, expand and media", async () => {
    const rendered: RenderedPage[] = [];
    const server = await site(
      liquidTheme(
        {
          "single-articles": `${data({ latest: { entries: "articles", limit: 2, paginate: true, expand: ["related"] } })}<main data-template="single">{{ page.body }}<img src="{{ page.fields.cover.src | default: 'gone' }}">${TITLES("latest.items")}</main>`,
        },
        `${data({ footer: { singleton: "footer" } })}<div><nav>{% for item in menus.header %}<a href="{{ item.url }}">{{ item.label }}</a>{% endfor %}</nav>{{ content }}<footer>{{ footer.fields.note }}</footer></div>`,
      ),
      { menu: true, onRendered: (page) => rendered.push(page) },
    );
    await server.registry.collections.create(
      {
        slug: "articles",
        labels: { singular: "Article", plural: "Articles" },
        fields: [
          { name: "title", label: "Title", type: "text", required: true },
          { name: "cover", label: "Cover", type: "media" },
          { name: "body", label: "Body", type: "richText" },
          { name: "related", label: "Related", type: "relation", to: "articles" },
        ],
        routing: { pattern: "/articles/:slug" },
      },
      system,
    );
    await server.registry.singletons.create(
      {
        slug: "footer",
        label: "Footer",
        fields: [{ name: "note", label: "Note", type: "richText" }],
      },
      system,
    );
    const [cover, inBody, inFooter] = [
      await addMedia(server),
      await addMedia(server),
      await addMedia(server),
    ];
    const image = (media: string) => ({ type: "image", attrs: { media, alt: "" } });
    const older = await server.entries.create(
      "articles",
      { values: { title: "Older" }, status: "published" },
      system,
    );
    const article = await server.entries.create(
      "articles",
      {
        values: {
          title: "Main",
          cover,
          related: older.id,
          body: {
            type: "doc",
            version: 1,
            content: [image(inBody), { type: "callout", content: [{ type: "text", text: "Hi" }] }],
          },
        },
        status: "published",
      },
      system,
    );
    const about = await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    const menu = await server.menus.create(
      { name: "Main", items: [{ key: "a", target: { kind: "entry", entryId: about.id } }] },
      system,
    );
    await server.menus.setLocations({ header: menu.id }, system);
    const admin = await signInAdmin(server);
    const footer = await admin.request("PUT", "/api/singletons/footer", {
      values: { note: { type: "doc", version: 1, content: [image(inFooter)] } },
    });
    expect(footer.status).toBe(200);

    const page = await visit(server, `/articles/${article.slug}`);
    expect(page.status).toBe(200);
    expect(page.html).toContain(`<a href="/about">About</a>`);
    expect(page.html).toContain(`src="/media/${cover}.png"`);
    expect(page.html).toContain(`/media/${inBody}.png`);
    expect(page.html).toContain(`/media/${inFooter}.png`);
    expect(page.html).toContain("<ul><li>Main</li><li>Older</li></ul>");

    expect(rendered.at(-1)).toEqual({
      key: `en /articles/${article.slug}`,
      tags: [
        "collection:articles",
        `entry:${about.id}`,
        `entry:${article.id}`,
        `entry:${older.id}`,
        `media:${cover}`,
        `media:${inBody}`,
        `media:${inFooter}`,
        `menu-location:header`,
        `menu:${menu.id}`,
        "plugin:@coreleaf/plugin-seo",
        "settings",
        "singleton:footer",
      ].sort(),
    });
    // What the render worked around: a node without a component.
    expect(server.unknownTypes.entries()).toEqual([
      { kind: "node", type: "callout", count: 1, lastPath: `/articles/${article.slug}` },
    ]);
  });

  it("expands the route entry's relations in one extra query, published targets only, with their tags; field_list gives their order", async () => {
    const rendered: RenderedPage[] = [];
    const server = await site(
      liquidTheme({
        "single-books": `<main><p id="author">{{ page.fields.writer.title | default: "-" }}</p><p id="series">{{ page.fields.series | map: "title" | join: "," }}</p><p id="fields">{% for row in page.field_list %}{{ row.name }}:{{ row.type }}:{{ row.multiple }} {% endfor %}</p></main>`,
      }),
      { onRendered: (page) => rendered.push(page) },
    );
    await server.registry.collections.create(
      {
        slug: "people",
        labels: { singular: "Person", plural: "People" },
        fields: [{ name: "name", label: "Name", type: "text" }],
        slugSource: "name",
      },
      system,
    );
    await server.registry.collections.create(
      {
        slug: "books",
        labels: { singular: "Book", plural: "Books" },
        fields: [
          { name: "name", label: "Name", type: "text", required: true, admin: { multiline: true } },
          { name: "writer", label: "Writer", type: "relation", to: "people" },
          { name: "series", label: "Series", type: "relation", to: "books", multiple: true },
        ],
        slugSource: "name",
        routing: { pattern: "/books/:slug" },
      },
      system,
    );
    const create = (
      collection: string,
      name: string,
      more: Record<string, unknown> = {},
      status = "published",
    ) =>
      server.entries.create(
        collection,
        { values: { name, ...more }, status: status as "published" },
        system,
      );
    const ada = await create("people", "Ada");
    const first = await create("books", "First");
    const draft = await create("books", "Draft", {}, "draft");
    const second = await create("books", "Second");
    const book = await create("books", "Third", {
      writer: ada.id,
      series: [first.id, draft.id, second.id],
    });

    const list = vi.spyOn(server.entries, "list");
    const page = await visit(server, `/books/${book.slug}`);
    expect(page.status).toBe(200);
    expect(page.html).toContain('<p id="author">Ada</p><p id="series">First,Second</p>');
    // Two target collections (people and books): one query each, and no other.
    expect(list.mock.calls.map(([collection]) => collection).sort()).toEqual(["books", "people"]);
    expect(rendered.at(-1)?.tags).toEqual(
      expect.arrayContaining([`entry:${ada.id}`, `entry:${first.id}`, `entry:${second.id}`]),
    );
    expect(rendered.at(-1)?.tags).not.toContain(`entry:${draft.id}`);

    // The title field heads the page; the rest, in the definition's order.
    expect(page.html).toContain('<p id="fields">writer:relation:false series:relation:true </p>');
  });

  it("lists the entries related to the page's entry: a species' products, by its own template (ADR 0027)", async () => {
    const server = await site(
      liquidTheme({
        "single-species": `${data({ items: { entries: "products", order: { by: "title", direction: "asc" }, filters: [{ field: "species", op: "relates", to: "page" }] } })}<main>${TITLES("items")}</main>`,
      }),
    );
    for (const [slug, routing] of [
      ["species", "/kinds/:slug"],
      ["products", "/item/:slug"],
    ] as const) {
      await server.registry.collections.create(
        {
          slug,
          labels: { singular: slug, plural: slug },
          fields: [
            { name: "name", label: "Name", type: "text", required: true },
            ...(slug === "products"
              ? [
                  {
                    name: "species",
                    label: "Species",
                    type: "relation",
                    to: "species",
                    multiple: true,
                  } as const,
                ]
              : []),
          ],
          slugSource: "name",
          routing: { pattern: routing },
        },
        system,
      );
    }
    const create = (collection: string, name: string, more: Record<string, unknown> = {}) =>
      server.entries.create(collection, { values: { name, ...more }, status: "published" }, system);
    const cats = await create("species", "Cats");
    const dogs = await create("species", "Dogs");
    await create("products", "Drops", { species: [cats.id, dogs.id] });
    await create("products", "Collar", { species: [dogs.id] });
    await create("products", "Brush", { species: [cats.id] });

    expect((await visit(server, "/kinds/cats")).html).toContain(
      "<ul><li>Brush</li><li>Drops</li></ul>",
    );
    expect((await visit(server, "/kinds/dogs")).html).toContain(
      "<ul><li>Collar</li><li>Drops</li></ul>",
    );
    // A new product of the species: the cached page changes (its collection's tag).
    await create("products", "Bowl", { species: [cats.id] });
    expect((await visit(server, "/kinds/cats")).html).toContain(
      "<ul><li>Bowl</li><li>Brush</li><li>Drops</li></ul>",
    );
  });

  it("gives a query's summaries the fields it names: text, a term, a relation; rich text never, internal fields never", async () => {
    const rendered: RenderedPage[] = [];
    const card =
      "{% for p in items %}<li>{{ p.title }}|{{ p.fields.code }}|{{ p.fields.kind.name }}|{{ p.fields.maker.title }}|{{ p.fields.body | default: 'nil' }}|{{ p.fields.secret | default: 'nil' }}|{{ p.fields.maker.fields.size }}</li>{% endfor %}";
    const server = await site(
      liquidTheme({
        home: `${data({ items: { entries: "products", order: { by: "title", direction: "asc" }, fields: ["code", "kind", "maker", "body", "secret"] } })}<main><ul>${card}</ul></main>`,
      }),
      { onRendered: (page) => rendered.push(page) },
    );
    await server.registry.taxonomies.create(
      { slug: "kinds", labels: { singular: "Kind", plural: "Kinds" } },
      system,
    );
    for (const [slug, fields] of [
      ["makers", [{ name: "name", label: "Name", type: "text", required: true }]],
      [
        "products",
        [
          { name: "name", label: "Name", type: "text", required: true },
          { name: "code", label: "Code", type: "text" },
          { name: "kind", label: "Kind", type: "term", taxonomy: "kinds" },
          { name: "maker", label: "Maker", type: "relation", to: "makers" },
          { name: "body", label: "Body", type: "richText" },
          { name: "secret", label: "Secret", type: "text", public: false },
        ],
      ],
    ] as const) {
      await server.registry.collections.create(
        { slug, labels: { singular: slug, plural: slug }, fields: [...fields], slugSource: "name" },
        system,
      );
    }
    const admin = await signInAdmin(server);
    const drops = (
      await admin.request<{ id: string }>("POST", "/api/taxonomies/kinds/terms", { name: "Drops" })
    ).body.id;
    const create = (collection: string, values: Record<string, unknown>) =>
      server.entries.create(collection, { values, status: "published" }, system);
    const acme = await create("makers", { name: "Acme" });
    const body = {
      type: "doc",
      version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: "Long" }] }],
    };
    await create("products", {
      name: "Alpha",
      code: "Q-1",
      kind: drops,
      maker: acme.id,
      body,
      secret: "x",
    });
    await create("products", { name: "Beta" });

    vi.mocked(publicTermsByIds).mockClear();
    const page = await visit(server, "/");
    expect(page.status).toBe(200);
    expect(page.html).toContain(
      "<ul><li>Alpha|Q-1|Drops|Acme|nil|nil|0</li><li>Beta||||nil|nil|</li></ul>",
    );
    // Every summary's terms in one query; the term and the maker are the page's tags.
    expect(publicTermsByIds).toHaveBeenCalledTimes(1);
    expect(rendered.at(-1)?.tags).toEqual(
      expect.arrayContaining([`term:${drops}`, `entry:${acme.id}`]),
    );
  });

  it("expands relations and terms in at most two extra queries, entries and terms, and none without them", async () => {
    const rendered: RenderedPage[] = [];
    const server = await site(liquidTheme({}), { onRendered: (page) => rendered.push(page) });
    await server.registry.taxonomies.create(
      { slug: "moods", labels: { singular: "Mood", plural: "Moods" } },
      system,
    );
    await server.registry.collections.create(
      {
        slug: "notes",
        labels: { singular: "Note", plural: "Notes" },
        fields: [
          { name: "title", label: "Title", type: "text" },
          { name: "see", label: "See also", type: "relation", to: "notes", multiple: true },
          { name: "next", label: "Next", type: "relation", to: "notes" },
          { name: "mood", label: "Mood", type: "term", taxonomy: "moods" },
        ],
        routing: { pattern: "/notes/:slug" },
        supports: { taxonomies: ["categories", "tags"] },
      },
      system,
    );
    const admin = await signInAdmin(server);
    const term = async (taxonomy: string, name: string) =>
      (await admin.request<{ id: string }>("POST", `/api/taxonomies/${taxonomy}/terms`, { name }))
        .body.id;
    const [calm, news, tip] = [
      await term("moods", "Calm"),
      await term("categories", "News"),
      await term("tags", "Tip"),
    ];
    const note = (title: string, values: Record<string, unknown> = {}, terms = {}) =>
      server.entries.create(
        "notes",
        { values: { title, ...values }, terms, status: "published" },
        system,
      );
    const first = await note("First");
    const next = await note("Next");
    const entry = await note(
      "With relations",
      { see: [first.id], next: next.id, mood: calm },
      { categories: [news], tags: [tip] },
    );
    const list = vi.spyOn(server.entries, "list");
    vi.mocked(publicTermsByIds).mockClear();
    expect((await visit(server, `/notes/${entry.slug}`)).status).toBe(200);
    // One for the related entries, one for every term: field and taxonomies alike.
    expect(list).toHaveBeenCalledTimes(1);
    expect(publicTermsByIds).toHaveBeenCalledTimes(1);
    expect(rendered.at(-1)?.tags).toEqual(
      expect.arrayContaining([`term:${calm}`, `term:${news}`, `term:${tip}`]),
    );

    // A page of a collection without relation nor term fields, nor taxonomies: no query at all.
    list.mockClear();
    vi.mocked(publicTermsByIds).mockClear();
    const page = await server.entries.create(
      "pages",
      { values: { title: "Plain" }, status: "published" },
      system,
    );
    expect((await visit(server, `/${page.slug}`)).status).toBe(200);
    expect(list).not.toHaveBeenCalled();
    expect(publicTermsByIds).not.toHaveBeenCalled();
  });

  it("keeps internal fields from the public API, template queries, expanded relations and field_list (ADR 0043)", async () => {
    const server = await site(
      liquidTheme({
        "single-notes": `${data({ notes: { entries: "notes" } })}<p id="keys">{% for field in page.fields %}{{ field[0] }} {% endfor %}</p><p id="writer">{{ page.fields.writer.title }}</p><p id="rows">{% for row in page.field_list %}{{ row.name }} {% endfor %}</p><p id="listed">{{ notes | map: "title" | join: "," }}</p>`,
      }),
    );
    await server.registry.collections.create(
      {
        slug: "people",
        labels: { singular: "Person", plural: "People" },
        fields: [
          { name: "name", label: "Name", type: "text", required: true },
          { name: "email", label: "Email", type: "text", public: false },
        ],
        slugSource: "name",
      },
      system,
    );
    await server.registry.collections.create(
      {
        slug: "notes",
        labels: { singular: "Note", plural: "Notes" },
        fields: [
          { name: "title", label: "Title", type: "text", required: true },
          { name: "secret", label: "Secret", type: "text", public: false },
          { name: "writer", label: "Writer", type: "relation", to: "people" },
        ],
        routing: { pattern: "/notes/:slug" },
      },
      system,
    );
    const person = await server.entries.create(
      "people",
      { values: { name: "Ana", email: "ana@example.com" }, status: "published" },
      system,
    );
    const note = await server.entries.create(
      "notes",
      {
        values: { title: "Hello", secret: "only editors", writer: person.id },
        status: "published",
      },
      system,
    );

    const page = await visit(server, `/notes/${note.slug}`);
    expect(server.renderErrors.entries()).toEqual([]);
    expect(page.status).toBe(200);
    expect(page.html).not.toContain("only editors");
    expect(page.html).not.toContain("ana@example.com");
    expect(page.html).toContain('<p id="keys">title writer </p><p id="writer">Ana</p>');
    expect(page.html).toContain('<p id="rows">writer </p>');
    expect(page.html).toContain('<p id="listed">Hello</p>');

    // The REST API: the public does not get them; an editor does.
    const publicly = await anonymous(server).get<{ values: Record<string, unknown> }>(
      `/api/collections/notes/entries/${note.id}`,
    );
    expect(publicly.body.values).toEqual({ title: "Hello", writer: person.id });
    const all = await anonymous(server).get<{ items: { values: Record<string, unknown> }[] }>(
      "/api/collections/notes/entries",
    );
    expect(all.body.items.map((item) => item.values)).toEqual([
      { title: "Hello", writer: person.id },
    ]);
    const admin = await signInAdmin(server);
    const edited = await admin.get<{ values: Record<string, unknown> }>(
      `/api/collections/notes/entries/${note.id}`,
    );
    expect(edited.body.values).toMatchObject({ secret: "only editors" });
  });
});
