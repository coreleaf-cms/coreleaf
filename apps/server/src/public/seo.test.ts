import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { insertMedia, sessionOf, uuidv7 } from "@coreleaf/db";
import { describe, expect, it } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, SITE, signInAdmin, solidPng, testFolder } from "../test-helpers.ts";

/** The head of public pages for search engines and link previews (phase 3 task 7). */
const system = { actor: SYSTEM_ACTOR };

/** A request whose `Host` names another site: nothing in the page may follow it. */
async function visit(server: Server, path: string) {
  const res = await server.app.request(`http://evil.example${path}`, {
    headers: { host: "evil.example" },
  });
  return { status: res.status, html: await res.text() };
}

const meta = (html: string, name: string) =>
  new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"/>`).exec(html)?.[1] ?? null;
const canonical = (html: string) => /<link rel="canonical" href="([^"]*)"\/>/.exec(html)?.[1];

const doc = (...paragraphs: string[]) => ({
  type: "doc",
  version: 1,
  content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
});

async function addImage(server: Server): Promise<string> {
  const id = uuidv7();
  const at = new Date().toISOString();
  await insertMedia(sessionOf(server.database), {
    id,
    storageKey: `${id}.jpg`,
    filename: "lake.jpg",
    mime: "image/jpeg",
    size: 1,
    width: 2400,
    height: 1600,
    alt: "A lake at dawn",
    checksum: null,
    storage: "local",
    variantsRecipe: null,
    variants: [320, 1024, 1600].map((width) => ({
      width,
      height: Math.round((width * 2) / 3),
      key: `${id}-${width}.jpg`,
      size: 1,
    })),
    createdBy: null,
    createdAt: at,
    updatedAt: at,
  });
  return id;
}

describe("the head of public pages", () => {
  it("describes a post by its excerpt, with absolute URLs from the base URL, never the Host", async () => {
    const server = await bootTestServer();
    const image = await addImage(server);
    const post = await server.entries.create(
      "posts",
      {
        values: {
          title: "Hello",
          excerpt: "Fish & chips <b>",
          featuredImage: image,
          body: doc("Not the description"),
        },
        status: "published",
      },
      system,
    );
    const { html } = await visit(server, `/${post.slug}`);
    expect(html).not.toContain("evil.example");
    expect(meta(html, "description")).toBe("Fish &amp; chips &lt;b>");
    expect(canonical(html)).toBe(`${SITE}/${post.slug}`);
    expect(meta(html, "og:url")).toBe(`${SITE}/${post.slug}`);
    expect(meta(html, "og:type")).toBe("article");
    expect(meta(html, "og:title")).toBe("Hello");
    // The variant nearest 1200 px, absolute, with its size and the library's alt text.
    expect(meta(html, "og:image")).toBe(`${SITE}/media/${image}-1024.jpg`);
    expect(meta(html, "og:image:width")).toBe("1024");
    expect(meta(html, "og:image:height")).toBe("683");
    expect(meta(html, "og:image:alt")).toBe("A lake at dawn");
    expect(html).toContain(
      `<link rel="alternate" type="application/rss+xml" title="localhost:3000" href="${SITE}/feed.xml"/>`,
    );
  });

  it("never puts a WebP variant in the head: the preview is the original, and nothing without the plugin", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    // A real upload: its variants are WebP (ADR 0023, amended).
    const bytes = solidPng(1600, 900);
    const uploaded = await admin.request<{ id: string; url: string }>(
      "POST",
      "/api/media?filename=lake.png&alt=A%20lake",
      bytes,
      { "content-type": "image/png" },
    );
    expect(uploaded.status).toBe(201);
    const image = uploaded.body;
    const post = await server.entries.create(
      "posts",
      {
        values: { title: "Hello", excerpt: "Short", featuredImage: image.id, body: doc("Body") },
        status: "published",
      },
      system,
    );
    const head = (html: string) => html.slice(0, html.indexOf("</head>"));
    const withSeo = head((await visit(server, `/${post.slug}`)).html);
    expect(meta(withSeo, "og:image")).toBe(`${SITE}${image.url}`);
    expect(withSeo).not.toMatch(/\.webp/);
    await admin.post("/api/plugins/deactivate", { plugin: "@coreleaf/plugin-seo", confirm: true });
    expect(head((await visit(server, `/${post.slug}`)).html)).not.toMatch(/\.webp/);
  });

  it("describes a page without an excerpt by its first rich text field, and an empty one not at all", async () => {
    const server = await bootTestServer();
    const long = `${"Words that go on ".repeat(15)}and end here.`;
    await server.entries.create(
      "pages",
      { values: { title: "About", body: doc("First paragraph.", long) }, status: "published" },
      system,
    );
    await server.entries.create(
      "pages",
      { values: { title: "Empty", body: doc() }, status: "published" },
      system,
    );
    const about = (await visit(server, "/about")).html;
    const description = meta(about, "description") ?? "";
    expect(description.startsWith("First paragraph. Words that go on")).toBe(true);
    expect(description.endsWith("…")).toBe(true);
    expect([...description].length).toBeLessThanOrEqual(161);
    expect(meta(about, "og:type")).toBe("website");
    expect(meta(about, "og:image")).toBeNull();

    const empty = (await visit(server, "/empty")).html;
    expect(meta(empty, "description")).toBeNull();
    expect(meta(empty, "og:description")).toBeNull();
  });

  it("gives the front page the tagline in its title and description, only when there is one", async () => {
    const server = await bootTestServer();
    const before = (await visit(server, "/")).html;
    expect(before).toContain("<title>localhost:3000</title>");
    expect(meta(before, "description")).toBeNull();

    await server.settings.update({ siteName: "Leaf", "site.tagline": "Notes & sketches" }, system);
    const after = (await visit(server, "/")).html;
    expect(after).toContain("<title>Leaf — Notes &amp; sketches</title>");
    expect(meta(after, "description")).toBe("Notes &amp; sketches");
    expect(meta(after, "og:title")).toBe("Leaf");
    expect(canonical(after)).toBe(`${SITE}/`);
  });

  it("keeps only the listing's page in the canonical URL, and describes a term by its description", async () => {
    const server = await bootTestServer();
    await server.settings.update({ "reading.perPage": 1 }, system);
    for (const title of ["One", "Two"]) {
      await server.entries.create("posts", { values: { title }, status: "published" }, system);
    }
    expect(canonical((await visit(server, "/?page=2&utm_source=x")).html)).toBe(`${SITE}/?page=2`);
    expect(canonical((await visit(server, "/?utm_source=x")).html)).toBe(`${SITE}/`);

    const admin = await signInAdmin(server);
    const term = await admin.request<{ slug: string }>("POST", "/api/taxonomies/categories/terms", {
      name: "News",
      description: "What happened",
    });
    const news = (await visit(server, `/categories/${term.body.slug}`)).html;
    expect(meta(news, "description")).toBe("What happened");
    expect(canonical(news)).toBe(`${SITE}/categories/${term.body.slug}`);
  });

  // Phase 4 task 5b-3: the seo plugin writes what the core wrote before; the
  // same tags with the same values, whatever their order (ADR 0048).
  it("writes the same search and preview tags on every kind of page as the core did before the seo plugin", async () => {
    const server = await bootTestServer();
    await server.settings.update({ "site.tagline": "Notes & more" }, system);
    const image = await addImage(server);
    const post = await server.entries.create(
      "posts",
      {
        values: { title: "Hello", excerpt: "Short", featuredImage: image, body: doc("Body") },
        status: "published",
      },
      system,
    );
    await server.entries.create(
      "pages",
      { values: { title: "About", body: doc("We write things.") }, status: "published" },
      system,
    );
    const admin = await signInAdmin(server);
    const term = await admin.post<{ slug: string }>("/api/taxonomies/categories/terms", {
      name: "News",
      description: "What happened",
    });
    const tags = (html: string) =>
      [
        ...html
          .slice(0, html.indexOf("</head>"))
          .matchAll(/<(?:meta (?:name|property)|link rel)="[^>]*\/>/g),
      ]
        .map((m) => m[0])
        .filter(
          (tag) => !/name="(?:viewport|robots)"|rel="(?:stylesheet|modulepreload|icon)"/.test(tag),
        )
        .sort();
    const og = (path: string, type: string, title: string) => [
      `<meta property="og:locale" content="en"/>`,
      `<meta property="og:site_name" content="localhost:3000"/>`,
      `<meta property="og:title" content="${title}"/>`,
      `<meta property="og:type" content="${type}"/>`,
      `<meta property="og:url" content="${SITE}${path}"/>`,
    ];
    const feed = `<link rel="alternate" type="application/rss+xml" title="localhost:3000" href="${SITE}/feed.xml"/>`;
    const expected: Record<string, string[]> = {
      [`/${post.slug}`]: [
        `<link rel="canonical" href="${SITE}/${post.slug}"/>`,
        feed,
        `<meta name="description" content="Short"/>`,
        `<meta property="og:description" content="Short"/>`,
        `<meta property="og:image" content="${SITE}/media/${image}-1024.jpg"/>`,
        `<meta property="og:image:alt" content="A lake at dawn"/>`,
        `<meta property="og:image:height" content="683"/>`,
        `<meta property="og:image:width" content="1024"/>`,
        ...og(`/${post.slug}`, "article", "Hello"),
      ],
      "/about": [
        `<link rel="canonical" href="${SITE}/about"/>`,
        feed,
        `<meta name="description" content="We write things."/>`,
        `<meta property="og:description" content="We write things."/>`,
        ...og("/about", "website", "About"),
      ],
      "/": [
        `<link rel="canonical" href="${SITE}/"/>`,
        feed,
        `<meta name="description" content="Notes &amp; more"/>`,
        `<meta property="og:description" content="Notes &amp; more"/>`,
        ...og("/", "website", "localhost:3000"),
      ],
      [`/categories/${term.body.slug}`]: [
        `<link rel="canonical" href="${SITE}/categories/${term.body.slug}"/>`,
        feed,
        `<meta name="description" content="What happened"/>`,
        `<meta property="og:description" content="What happened"/>`,
        ...og(`/categories/${term.body.slug}`, "website", "News"),
      ],
    };
    for (const [path, want] of Object.entries(expected)) {
      expect(tags((await visit(server, path)).html), path).toEqual([...want].sort());
    }
  });

  it("leaves only the title, the canonical URL and the feed while the seo plugin is deactivated, and keeps the data", async () => {
    const server = await bootTestServer();
    const post = await server.entries.create(
      "posts",
      { values: { title: "Hello", excerpt: "Short", body: doc("Body") }, status: "published" },
      system,
    );
    const admin = await signInAdmin(server);
    await admin.post("/api/plugins/deactivate", { plugin: "@coreleaf/plugin-seo", confirm: true });
    const { html } = await visit(server, `/${post.slug}`);
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain("<title>Hello · localhost:3000</title>");
    expect(canonical(head)).toBe(`${SITE}/${post.slug}`);
    expect(head).toContain('type="application/rss+xml"');
    expect(head).not.toContain('name="description"');
    expect(head).not.toContain("og:");
    // Its data is the entry's: activating it again brings the tags back.
    await admin.post("/api/plugins/activate", { plugin: "@coreleaf/plugin-seo" });
    expect(meta((await visit(server, `/${post.slug}`)).html, "description")).toBe("Short");
  });

  it("gives any collection with an SEO group its tags, the group first", async () => {
    const folder = testFolder();
    const image = (name: string) => ({ name, label: name, type: "media" });
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({
        collections: [
          {
            slug: "products",
            labels: { singular: "Product", plural: "Products" },
            routing: { pattern: "/shop/:slug" },
            fields: [
              { name: "title", label: "Title", type: "text", required: true },
              { name: "blurb", label: "Blurb", type: "text" },
              image("photo"),
              {
                name: "seo",
                label: "SEO",
                type: "group",
                fields: [
                  { name: "title", label: "Title", type: "text" },
                  { name: "description", label: "Description", type: "text" },
                  image("image"),
                ],
              },
            ],
            fieldRoles: { summary: "blurb", image: "photo" },
          },
        ],
      })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const photo = await addImage(server);
    const plain = await server.entries.create(
      "products",
      { values: { title: "Shirt", blurb: "A blue shirt", photo }, status: "published" },
      system,
    );
    const tuned = await server.entries.create(
      "products",
      {
        values: {
          title: "Hat",
          blurb: "A hat",
          photo,
          seo: { title: "The best hat", description: "Warm and dry" },
        },
        status: "published",
      },
      system,
    );
    const first = (await visit(server, `/shop/${plain.slug}`)).html;
    expect(meta(first, "description")).toBe("A blue shirt");
    expect(meta(first, "og:title")).toBe("Shirt");
    expect(meta(first, "og:type")).toBe("website");
    expect(meta(first, "og:image")).toBe(`${SITE}/media/${photo}-1024.jpg`);
    const second = (await visit(server, `/shop/${tuned.slug}`)).html;
    expect(meta(second, "description")).toBe("Warm and dry");
    expect(meta(second, "og:title")).toBe("The best hat");
    // The page's own title stays the core's.
    expect(second).toContain("<title>Hat · localhost:3000</title>");
  });

  it("says noindex on every page while search engines are discouraged", async () => {
    const server = await bootTestServer();
    await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    expect((await visit(server, "/about")).html).not.toContain('name="robots"');
    await server.settings.update({ "reading.discourageSearchEngines": true }, system);
    for (const path of ["/", "/about", "/no-such-page"]) {
      expect((await visit(server, path)).html, path).toContain(
        '<meta name="robots" content="noindex"/>',
      );
    }
  });
});
