// What a page loads only when its theme's files read it (ADR 0027, amended):
// the terms of listed entries, and an entry's previous and next.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createTermsService, SYSTEM_ACTOR } from "@coreleaf/core";
import { sqliteStatementsOf } from "@coreleaf/db/testing";
import { PREVIEW_FORM_FIELD } from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };

/** The statement that loads terms by id, and the one that finds a neighbor. */
const TERMS_SQL = "FROM cms_terms t LEFT JOIN cms_routes r";
const NEIGHBOR_SQL = "published_at IS NOT NULL AND (published_at";

/** A Liquid theme in a site's folder, active, of these files only. */
function site(files: Readonly<Record<string, string>>): Record<string, string> {
  const folder = testFolder();
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ name: "theme-reads", version: "1.0.0" }),
    "theme.json": JSON.stringify({ engines: { cms: ">=0.1.0" } }),
    "templates/index.liquid": "<h1>{{ page.title }}</h1>",
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(folder, "theme", path)), { recursive: true });
    writeFileSync(join(folder, "theme", path), text);
  }
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({
      themes: ["./theme"],
      settings: { "theme.active": "theme-reads" },
    })};\n`,
  );
  return { CMS_SITE_DIR: folder };
}

/** The home page lists the posts; the part shows each one's tags. */
const LISTING_WITH_TERMS = {
  "templates/home.liquid":
    '<ul>{% for post in listing.items %}<li>{{ post.title }}{% render "tags", entry: post %}</li>{% endfor %}</ul>',
  "parts/tags.liquid":
    '{% for tag in entry.terms.tags %}<em class="tag">{{ tag.name }}</em>{% endfor %}',
};

/** A post shows its previous and next under the names a theme gives them. */
const SINGLE_WITH_NEIGHBORS = {
  "templates/single-posts.liquid":
    '<h1>{{ post.title }}</h1>{% assign older = post.previous %}{% if older %}<a rel="prev" href="{{ older.url }}">{{ older.title }}</a>{% endif %}{% if post.next %}<a rel="next" href="{{ post.next.url }}">{{ post.next.title }}</a>{% endif %}',
};

/** The SQL a request runs, its page rendered again rather than read from the cache. */
async function statementsOf(server: Server, path: string) {
  server.pageCache.clear();
  const { result, statements } = await sqliteStatementsOf(async () => {
    const res = await server.app.request(path);
    return { status: res.status, html: await res.text() };
  });
  return { ...result, sql: statements };
}

async function visit(server: Server, path: string) {
  const res = await server.app.request(path);
  return { status: res.status, html: await res.text() };
}

const at = (minute: number) => new Date(Date.UTC(2026, 2, 4, 12, minute)).toISOString();

async function boot(files: Readonly<Record<string, string>>) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const server = await bootTestServer(site(files), { logger });
  const terms = createTermsService({
    database: server.database,
    registry: server.registry,
    changes: server.changes,
  });
  const tag = await terms.create("tags", { name: "Field work" }, system);
  let n = 0;
  const post = (minute: number, title = `Post ${++n}`) =>
    server.entries.create(
      "posts",
      {
        values: { title },
        status: "published",
        publishedAt: at(minute),
        terms: { tags: [tag.id] },
      },
      system,
    );
  return { server, terms, tag, post };
}

describe("the terms of listed entries (ADR 0027, amended)", () => {
  it("are loaded in one query: they add as many statements to 20 entries as to 2", async () => {
    // The same listing without the terms: what showing them adds is the difference.
    const plain = {
      "templates/home.liquid":
        "<ul>{% for post in listing.items %}<li>{{ post.title }}</li>{% endfor %}</ul>",
    };
    const added: number[] = [];
    for (const count of [2, 20]) {
      const counts: number[] = [];
      for (const files of [LISTING_WITH_TERMS, plain]) {
        const { server, post } = await boot(files);
        for (let minute = 1; minute <= count; minute++) await post(minute);
        const page = await statementsOf(server, "/");
        expect(page.status).toBe(200);
        if (files === LISTING_WITH_TERMS) {
          expect(page.html.match(/class="tag">Field work</g)).toHaveLength(Math.min(count, 10));
          expect(page.sql.filter((text) => text.includes(TERMS_SQL))).toHaveLength(1);
        }
        counts.push(page.sql.length);
      }
      added.push((counts[0] ?? 0) - (counts[1] ?? 0));
    }
    // The terms' query, and the site's locale it reads: the same for 2 entries as for 20.
    expect(added[0]).toBeGreaterThan(0);
    expect(added[1]).toBe(added[0]);
  });

  it("are loaded for an entries query's items too", async () => {
    const { server, post } = await boot({
      "templates/home.liquid":
        '{% data %}{ "latest": { "entries": "posts", "limit": 5 } }{% enddata %}{% for post in latest %}{% render "tags", entry: post %}{% endfor %}',
      "parts/tags.liquid": LISTING_WITH_TERMS["parts/tags.liquid"],
    });
    await post(1);
    await post(2);
    const page = await statementsOf(server, "/");
    expect(page.html.match(/class="tag">Field work</g)).toHaveLength(2);
    expect(page.sql.filter((text) => text.includes(TERMS_SQL))).toHaveLength(1);
  });

  it("are not loaded when no file of the page reads them", async () => {
    const { server, post } = await boot({
      "templates/home.liquid":
        "<ul>{% for post in listing.items %}<li>{{ post.title }}</li>{% endfor %}</ul>",
    });
    await post(1);
    await post(2);
    const page = await statementsOf(server, "/");
    expect(page.html).toContain("<li>Post 2</li>");
    expect(page.sql.filter((text) => text.includes(TERMS_SQL))).toEqual([]);
  });

  it("update a cached listing when a term it shows is renamed", async () => {
    const { server, terms, tag, post } = await boot(LISTING_WITH_TERMS);
    await post(1);
    expect((await visit(server, "/")).html).toContain("Field work");
    expect((await visit(server, "/")).html).toContain("Field work");
    expect(server.pageCache.stats().hits).toBeGreaterThan(0);
    await terms.update("tags", tag.id, { name: "Fieldwork" }, system);
    expect((await visit(server, "/")).html).toContain('class="tag">Fieldwork<');
  });
});

describe("a terms query (ADR 0027, amended)", () => {
  it("gives every term its page, in one query, and follows a rename", async () => {
    const { server, terms, tag } = await boot({
      "templates/home.liquid":
        '{% data %}{ "topics": { "terms": "tags" } }{% enddata %}<nav>{% for topic in topics %}<a href="{{ topic.url }}">{{ topic.name }}</a>{% endfor %}</nav>',
    });
    await terms.create("tags", { name: "Night skies" }, system);
    const page = await statementsOf(server, "/");
    expect(page.html).toContain('<a href="/tags/field-work">Field work</a>');
    expect(page.html).toContain('<a href="/tags/night-skies">Night skies</a>');
    expect(page.sql.filter((text) => text.includes(TERMS_SQL))).toHaveLength(1);
    expect((await visit(server, "/")).html).toContain("Field work");
    await terms.update("tags", tag.id, { name: "Fieldwork" }, system);
    expect((await visit(server, "/")).html).toContain(">Fieldwork</a>");
  });
});

describe("an entry's previous and next (ADR 0027, amended)", () => {
  it("are the published posts just before and after, nil at the ends", async () => {
    const { server, post } = await boot(SINGLE_WITH_NEIGHBORS);
    await post(1, "Oldest");
    await post(2, "Middle");
    await post(3, "Newest");
    const middle = await visit(server, "/middle");
    expect(middle.html).toMatch(/rel="prev" href="\/oldest">Oldest</);
    expect(middle.html).toMatch(/rel="next" href="\/newest">Newest</);
    const newest = await visit(server, "/newest");
    expect(newest.html).toContain('rel="prev"');
    expect(newest.html).not.toContain('rel="next"');
    expect((await visit(server, "/oldest")).html).not.toContain('rel="prev"');
  });

  it("are nil in a draft's preview, without a query", async () => {
    const { server, post } = await boot(SINGLE_WITH_NEIGHBORS);
    await post(1, "Oldest");
    const middle = await post(2, "Middle");
    await post(3, "Newest");
    const admin = await signInAdmin(server);
    const { result: res, statements: sql } = await sqliteStatementsOf(() =>
      admin.request(
        "POST",
        `/api/preview/collections/posts/entries/${middle.id}`,
        new TextEncoder().encode(
          new URLSearchParams({
            [PREVIEW_FORM_FIELD]: JSON.stringify({ values: { title: "Middle, unsaved" } }),
          }).toString(),
        ),
        { "content-type": "application/x-www-form-urlencoded" },
      ),
    );
    expect(res.status).toBe(200);
    const html = String(res.body);
    expect(html).toContain("Middle, unsaved");
    expect(html).not.toMatch(/rel="(prev|next)"/);
    expect(sql.filter((text) => text.includes(NEIGHBOR_SQL))).toEqual([]);
  });

  it("are nil in a hierarchical collection, without a query", async () => {
    const { server } = await boot({
      "templates/page.liquid":
        "<h1>{{ page.title }}</h1>{% if page.previous %}<p>previous</p>{% endif %}{% if page.next %}<p>next</p>{% endif %}",
    });
    for (const [minute, title] of [
      [1, "First"],
      [2, "Second"],
      [3, "Third"],
    ] as const) {
      await server.entries.create(
        "pages",
        { values: { title }, status: "published", publishedAt: at(minute) },
        system,
      );
    }
    const page = await statementsOf(server, "/second");
    expect(page.html).toContain("<h1>Second</h1>");
    expect(page.html).not.toMatch(/<p>(previous|next)<\/p>/);
    expect(page.sql.filter((text) => text.includes(NEIGHBOR_SQL))).toEqual([]);
  });

  it("are not loaded when no file of the page reads them", async () => {
    const { server, post } = await boot({
      "templates/single-posts.liquid": "<h1>{{ post.title }}</h1>",
    });
    await post(1, "Oldest");
    await post(2, "Middle");
    const page = await statementsOf(server, "/middle");
    expect(page.html).toContain("<h1>Middle</h1>");
    expect(page.sql.filter((text) => text.includes(NEIGHBOR_SQL))).toEqual([]);
  });

  it("update both cached neighbors when a post is published between them", async () => {
    const { server, post } = await boot(SINGLE_WITH_NEIGHBORS);
    await post(1, "Oldest");
    await post(3, "Newest");
    for (const path of ["/oldest", "/newest", "/oldest", "/newest"]) await visit(server, path);
    expect(server.pageCache.stats().hits).toBe(2);
    await post(2, "Middle");
    expect((await visit(server, "/oldest")).html).toMatch(/rel="next" href="\/middle">Middle</);
    expect((await visit(server, "/newest")).html).toMatch(/rel="prev" href="\/middle">Middle</);
  });
});
