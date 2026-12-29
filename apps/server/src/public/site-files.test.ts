import { SYSTEM_ACTOR } from "@coreleaf/core";
import { createTestDatabaseUrl, testDialects } from "@coreleaf/db/testing";
import { EntrySlugSchema } from "@coreleaf/schema";
import { afterEach, describe, expect, it } from "vitest";
import type { Server } from "../boot.ts";
import {
  bootTestServer,
  changeDefinition,
  SITE,
  signInAdmin,
  testFolder,
} from "../test-helpers.ts";

/** `robots.txt`, the sitemap and the posts' feed (phase 3 task 7). */
const system = { actor: SYSTEM_ACTOR };
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

/** A request whose `Host` names another site: nothing in the answer may follow it. */
async function visit(server: Server, path: string) {
  const res = await server.app.request(`http://evil.example${path}`, {
    headers: { host: "evil.example" },
  });
  const body = await res.text();
  expect(body).not.toContain("evil.example");
  return { status: res.status, type: res.headers.get("content-type"), body };
}

const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, loc]) => loc);
const lastmodOf = (xml: string, url: string) =>
  new RegExp(`<loc>${url}</loc><lastmod>([^<]*)</lastmod>`).exec(xml)?.[1] ?? null;

describe.each(testDialects())("the site's files on %s", (dialect) => {
  async function boot(sitemapMaxUrls?: number) {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    return bootTestServer(
      { CMS_DATABASE_URL: database.url },
      sitemapMaxUrls === undefined ? {} : { sitemapMaxUrls },
    );
  }
  const publish = (server: Server, collection: string, title: string, extra = {}) =>
    server.entries.create(collection, { values: { title }, status: "published", ...extra }, system);

  /** A site with every kind of path, and some that must not be listed. */
  async function site(sitemapMaxUrls?: number) {
    const server = await boot(sitemapMaxUrls);
    const admin = await signInAdmin(server);
    const term = (name: string) =>
      admin.post<{ id: string; slug: string }>("/api/taxonomies/categories/terms", { name });
    const news = await term("News");
    await term("Empty");
    expect(
      (
        await changeDefinition(admin, "POST", "/api/schema/collections", {
          slug: "products",
          labels: { singular: "Product", plural: "Products" },
          fields: [{ name: "title", label: "Title", type: "text", required: true }],
          archive: true,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await changeDefinition(admin, "POST", "/api/schema/collections", {
          slug: "notes",
          labels: { singular: "Note", plural: "Notes" },
          fields: [{ name: "title", label: "Title", type: "text", required: true }],
          routing: false,
        })
      ).status,
    ).toBe(201);
    const hello = await publish(server, "posts", "Hello", {
      terms: { categories: [news.body.id] },
      publishedAt: "2026-12-01T10:00:00.000Z",
    });
    const latest = await publish(server, "posts", "Latest", {
      publishedAt: "2026-12-02T10:00:00.000Z",
    });
    await server.entries.create("posts", { values: { title: "Draft" } }, system);
    const trashed = await publish(server, "posts", "Trashed");
    await server.entries.trash("posts", trashed.id, system);
    await publish(server, "products", "Chair");
    await publish(server, "notes", "Private");
    const home = await publish(server, "pages", "Home");
    const blog = await publish(server, "pages", "Blog");
    await publish(server, "pages", "About");
    await server.settings.update(
      { "reading.frontPage": home.id, "reading.postsPage": blog.id },
      system,
    );
    return { server, hello, latest, home, blog, news: news.body };
  }

  it("lists every published path once, with lastmod, and nothing else", async () => {
    const { server, latest, home, blog, news } = await site();
    const res = await visit(server, "/sitemap.xml");
    expect(res.status).toBe(200);
    expect(res.type).toBe("application/xml; charset=utf-8");
    expect(locs(res.body)).toEqual(
      [
        "/",
        "/about",
        "/blog",
        "/categories/news",
        "/hello",
        "/latest",
        "/products",
        "/products/chair",
      ].map((path) => `${SITE}${path}`),
    );
    // The static front page is `/`; the posts page and the term change with their posts.
    const front = await server.entries.get("pages", home.id, system);
    expect(lastmodOf(res.body, `${SITE}/`)).toBe(front.updatedAt);
    // The posts page: its own change or its newest post's, whichever is later.
    const posts = await server.entries.get("pages", blog.id, system);
    expect(lastmodOf(res.body, `${SITE}/blog`)).toBe(
      [posts.updatedAt, latest.updatedAt].sort().at(-1),
    );
    expect(lastmodOf(res.body, `${SITE}/categories/${news.slug}`)).not.toBeNull();
    expect(res.body).not.toMatch(/draft|trashed|private|empty|home/);
  });

  it("drops the sitemap from the cache when anything is published", async () => {
    const { server } = await site();
    expect(locs((await visit(server, "/sitemap.xml")).body)).not.toContain(`${SITE}/fresh`);
    await publish(server, "posts", "Fresh");
    expect(locs((await visit(server, "/sitemap.xml")).body)).toContain(`${SITE}/fresh`);
    const admin = await signInAdmin(server);
    await admin.post("/api/taxonomies/categories/terms", { name: "Later" });
    expect(locs((await visit(server, "/sitemap.xml")).body)).toHaveLength(9);
  });

  it("becomes an index of parts above its limit", async () => {
    const { server } = await site(3);
    const index = await visit(server, "/sitemap.xml");
    expect(index.body).toContain("<sitemapindex");
    expect(locs(index.body)).toEqual([1, 2, 3].map((n) => `${SITE}/sitemap-${n}.xml`));
    const parts = [];
    for (const n of [1, 2, 3]) {
      const part = await visit(server, `/sitemap-${n}.xml`);
      expect(part.type).toBe("application/xml; charset=utf-8");
      parts.push(...locs(part.body));
    }
    expect(parts).toHaveLength(8);
    expect(parts[0]).toBe(`${SITE}/`);
    expect((await visit(server, "/sitemap-4.xml")).status).toBe(404);
  });

  it("has no parts while it is not an index", async () => {
    const { server } = await site();
    expect((await visit(server, "/sitemap-1.xml")).status).toBe(404);
  });

  it("feeds the 20 newest posts with their excerpt, a guid by id, and the tagline", async () => {
    const server = await boot();
    const first = await publish(server, "posts", "Fish & <chips>", {
      values: { title: "Fish & <chips>", excerpt: 'An "excerpt" & more' },
      publishedAt: "2026-01-01T00:00:00.000Z",
    });
    for (let day = 2; day <= 21; day += 1) {
      await publish(server, "posts", `Post ${day}`, {
        publishedAt: `2026-01-${String(day).padStart(2, "0")}T00:00:00.000Z`,
      });
    }
    let res = await visit(server, "/feed.xml");
    expect(res.status).toBe(200);
    expect(res.type).toBe("application/rss+xml; charset=utf-8");
    expect(res.body).toContain(
      `<title>localhost:3000</title><link>${SITE}/</link><description>Latest posts of localhost:3000</description><language>en</language><atom:link href="${SITE}/feed.xml" rel="self" type="application/rss+xml"/>`,
    );
    expect(res.body.match(/<item>/g)).toHaveLength(20);
    expect(res.body).toContain("<title>Post 21</title>");
    expect(res.body).not.toContain(first.id);

    // The oldest one comes back when a newer one leaves.
    await server.entries.trash(
      "posts",
      (await server.entries.list("posts", {}, system)).items[0]?.id ?? "",
      system,
    );
    await server.settings.update({ "site.tagline": "Notes & sketches" }, system);
    res = await visit(server, "/feed.xml");
    expect(res.body).toContain("<description>Notes &amp; sketches</description>");
    expect(res.body).toContain(
      `<item><title>Fish &amp; &lt;chips&gt;</title><link>${SITE}/fish-chips</link><guid isPermaLink="false">urn:uuid:${first.id}</guid><pubDate>Thu, 01 Jan 2026 00:00:00 GMT</pubDate><description>An &quot;excerpt&quot; &amp; more</description></item>`,
    );
  });

  it("serves robots.txt as text, open to assets and media, and closed while search engines are discouraged", async () => {
    const server = await boot();
    let res = await visit(server, "/robots.txt");
    expect(res.type).toBe("text/plain; charset=utf-8");
    expect(res.body).toBe(
      `User-agent: *\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`,
    );
    await server.settings.update({ "reading.discourageSearchEngines": true }, system);
    res = await visit(server, "/robots.txt");
    expect(res.body).toBe("User-agent: *\nDisallow: /\n");
  });

  it("serves the files at paths no entry can take", async () => {
    for (const path of ["robots.txt", "sitemap.xml", "feed.xml", "sitemap-1.xml"]) {
      expect(EntrySlugSchema.safeParse(path).success, path).toBe(false);
    }
  });
});
