import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Actor, CHANGE_EVENTS, HOOK_TIMING, SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf } from "@coreleaf/db";
import { createTestDatabaseUrl, testDialects } from "@coreleaf/db/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";
import { writeTestTheme } from "./fixture-theme.ts";
import {
  EVENT_PAGE_EFFECTS,
  HOOK_PAGE_EFFECTS,
  pageInvalidation,
  settingPageEffect,
} from "./page-cache-events.ts";
import type { RenderedPage } from "./pipeline.ts";

// Counts what reaches the database: a page served from the cache reaches nothing.
vi.mock("@coreleaf/db", async (original) => {
  const db = await original<typeof import("@coreleaf/db")>();
  return { ...db, sessionOf: vi.fn(db.sessionOf) };
});

/** The page cache on a site (ADR 0028, phase 3 task 5). */

const system = { actor: SYSTEM_ACTOR };
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
  vi.mocked(sessionOf).mockClear();
});

/** Posts show no menu; pages show the header menu: a change of the menu touches pages only. */
const LIST = "<ul>{% for item in listing.items %}<li>{{ item.title }}</li>{% endfor %}</ul>";
const TEMPLATES: Record<string, string> = {
  "templates/index.liquid": `<main data-template="index">{% if listing %}${LIST}{% endif %}</main>`,
  "templates/404.liquid": '<main data-template="404"></main>',
  "templates/single.liquid":
    '<main data-template="single"><h1>{{ post.title }}</h1>{% if post.author %}<p>By {{ post.author.name }}</p>{% endif %}</main>',
  "templates/page.liquid":
    '<main data-template="page"><nav>{% for item in menus.header %}<a href="{{ item.url }}">{{ item.label }}</a>{% endfor %}</nav><h1>{{ page.title }}</h1></main>',
  "templates/taxonomy.liquid": `<main data-template="taxonomy"><h1>{{ term.name }}</h1>${LIST}</main>`,
};

describe("what each change does to the cache", () => {
  it("classifies every hook, every change event and every built-in setting", () => {
    expect(Object.keys(HOOK_PAGE_EFFECTS).sort()).toEqual(Object.keys(HOOK_TIMING).sort());
    // Plugin hooks never invalidate by themselves: the breaker can switch them off.
    for (const [hook, { effect, by }] of Object.entries(HOOK_PAGE_EFFECTS)) {
      expect(effect === "none" || by === "entries:changed", hook).toBe(true);
    }
    expect(Object.keys(EVENT_PAGE_EFFECTS).sort()).toEqual([...CHANGE_EVENTS].sort());
  });

  it("knows every setting a site has, so a new one fails here until it is classified", async () => {
    const server = await bootTestServer({});
    const keys = server.settings.registry.list().map(({ key }) => key);
    expect(keys.length).toBeGreaterThan(10);
    for (const key of keys) expect(settingPageEffect(key), key).not.toBe("unclassified");
    // What shows on pages empties the cache; media limits and secrets do not.
    for (const key of ["reading.perPage", "reading.discourageSearchEngines", "siteName"]) {
      expect(pageInvalidation("settings:changed", { keys: [key] })).toBe("clear");
    }
    expect(pageInvalidation("settings:changed", { keys: ["media.maxBytes"] })).toBeNull();
    expect(pageInvalidation("settings:changed", { keys: ["an.unknown.key"] })).toBe("clear");
  });
});

describe.each(testDialects())("the page cache on %s", (dialect) => {
  async function site(
    collections: unknown[] = [],
    extra: { files?: Record<string, string>; namedTemplates?: Record<string, string[]> } = {},
  ) {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const folder = testFolder();
    const theme = writeTestTheme(join(folder, "theme"), {
      templates: [],
      files: { ...TEMPLATES, ...extra.files },
      menuLocations: { header: "Header" },
      ...(extra.namedTemplates !== undefined && { namedTemplates: extra.namedTemplates }),
    });
    const file = join(folder, "cms.config.ts");
    writeFileSync(
      file,
      `export default ${JSON.stringify({ collections, themes: ["./theme"], settings: { "theme.active": theme } })};\n`,
    );
    const rendered: RenderedPage[] = [];
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url, CMS_SITE_DIR: folder },
      { onRendered: (page) => rendered.push(page) },
    );
    /** The keys rendered since the last call. */
    const renders = () => rendered.splice(0).map(({ key }) => key);
    return { server, renders };
  }

  const visit = async (server: Server, path: string, headers: Record<string, string> = {}) => {
    const res = await server.app.request(path, { headers });
    return { status: res.status, headers: res.headers, html: await res.text() };
  };

  async function category(server: Server, name: string): Promise<{ id: string; slug: string }> {
    const admin = await signInAdmin(server);
    const res = await admin.request<{ id: string; slug: string }>(
      "POST",
      "/api/taxonomies/categories/terms",
      { name },
    );
    return res.body;
  }

  it("publishing drops the entry's page, the listings and terms that list it and the menu's pages, and no other", async () => {
    const { server, renders } = await site();
    const news = await category(server, "News");
    const misc = await category(server, "Misc");
    const post = (title: string, categories: string[], status: "draft" | "published") =>
      server.entries.create("posts", { values: { title }, terms: { categories }, status }, system);
    const other = await post("Other", [misc.id], "published");
    const quiet = await post("Quiet", [misc.id], "published");
    const draft = await post("Draft", [news.id], "draft");
    const page = (title: string) =>
      server.entries.create("pages", { values: { title }, status: "published" }, system);
    await page("About");
    await page("Contact");
    const menu = await server.menus.create(
      { name: "Main", items: [{ key: "a", target: { kind: "entry", entryId: draft.id } }] },
      system,
    );
    await server.menus.setLocations({ header: menu.id }, system);

    const paths = [
      "/",
      `/${other.slug}`,
      `/${quiet.slug}`,
      "/about",
      "/contact",
      `/categories/${news.slug}`,
      `/categories/${misc.slug}`,
    ];
    for (const path of paths) expect((await visit(server, path)).status, path).toBe(200);
    expect(renders()).toHaveLength(paths.length);
    for (const path of paths) await visit(server, path);
    expect(renders()).toEqual([]);

    await server.entries.update("posts", draft.id, { status: "published" }, system);
    for (const path of paths) await visit(server, path);
    // A term's page carries its taxonomy's collections: every category page lists posts.
    expect(renders().sort()).toEqual(
      [
        "en /",
        "en /about",
        "en /contact",
        `en /categories/${news.slug}`,
        `en /categories/${misc.slug}`,
      ].sort(),
    );
    expect((await visit(server, "/")).html).toContain("<li>Draft</li>");
  });

  it("moving an entry by hand drops the pages that list its collection in that order", async () => {
    const steps = {
      slug: "steps",
      labels: { singular: "Step", plural: "Steps" },
      fields: [{ name: "title", label: "Title", type: "text", required: true }],
      slugSource: "title",
      routing: false,
      supports: { sortable: true },
    };
    // A page whose template lists the steps in their manual order.
    const { server } = await site([steps], {
      namedTemplates: { pages: ["steps"] },
      files: {
        "templates/pages/steps.liquid":
          '{% data %}{ "steps": { "entries": "steps", "order": { "by": "position", "direction": "asc" } } }{% enddata %}<ul>{% for step in steps %}<li>{{ step.title }}</li>{% endfor %}</ul>',
      },
    });
    const step = (title: string) =>
      server.entries.create("steps", { values: { title }, status: "published" }, system);
    const [first, , third] = [await step("One"), await step("Two"), await step("Three")];
    const page = await server.entries.create(
      "pages",
      { values: { title: "Steps page" }, status: "published", template: "steps" },
      system,
    );
    expect(page.slug).toBe("steps-page");
    const shown = async () =>
      [...(await visit(server, "/steps-page")).html.matchAll(/<li>([^<]+)<\/li>/g)].map(
        (match) => match[1],
      );
    expect(await shown()).toEqual(["One", "Two", "Three"]);
    // Cached: the same until something changes.
    expect(await shown()).toEqual(["One", "Two", "Three"]);
    await server.entries.move(
      "steps",
      third.id,
      { parentId: null, before: first.id, expectedVersion: third.version },
      system,
    );
    expect(await shown()).toEqual(["Three", "One", "Two"]);
  });

  it("serves a page without reaching the database, and ten saves of a draft drop nothing", async () => {
    const { server, renders } = await site();
    await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    const draft = await server.entries.create("pages", { values: { title: "Later" } }, system);
    await visit(server, "/about");
    expect(renders()).toEqual(["en /about"]);

    vi.mocked(sessionOf).mockClear();
    const hit = await visit(server, "/about");
    expect(hit.html).toContain("<h1>About</h1>");
    expect(vi.mocked(sessionOf)).not.toHaveBeenCalled();

    const clear = vi.spyOn(server.pageCache, "clear");
    const invalidate = vi.spyOn(server.pageCache, "invalidateTags");
    for (let i = 0; i < 10; i += 1) {
      await server.entries.update("pages", draft.id, { values: { title: `Later ${i}` } }, system);
    }
    expect(invalidate).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    await visit(server, "/about");
    expect(renders()).toEqual([]);
  });

  it("keys a page by the parameters its render reads: ?page of a page that has none, any other parameter", async () => {
    const { server, renders } = await site();
    await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    for (let i = 0; i < 100; i += 1) await visit(server, "/about?page=7");
    expect(renders()).toEqual(["en /about"]);
    for (let i = 0; i < 20; i += 1) await visit(server, `/about?x=${Math.random()}`);
    expect(renders()).toEqual([]);
    expect(server.pageCache.stats()).toMatchObject({ entries: 1, hits: 119, misses: 1 });

    // A listing reads ?page: each page is its own entry.
    await server.settings.update({ "reading.perPage": 1 }, system);
    for (const title of ["a", "b"]) {
      await server.entries.create("posts", { values: { title }, status: "published" }, system);
    }
    await visit(server, "/");
    await visit(server, "/?page=2");
    await visit(server, "/?page=2&utm_source=x");
    expect(renders()).toEqual(["en /", "en /?page=2"]);
  });

  it("tells browsers to ask again, answers 304 to a matching ETag, and serves an unknown session the anonymous page", async () => {
    const { server, renders } = await site();
    await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    const first = await visit(server, "/about");
    const etag = first.headers.get("etag");
    expect(first.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    const again = await visit(server, "/about", { "if-none-match": `W/"other", ${etag}` });
    expect(again.status).toBe(304);
    expect(again.html).toBe("");
    expect(again.headers.get("etag")).toBe(etag);
    expect(again.headers.get("content-type")).toBeNull();
    expect(renders()).toEqual(["en /about"]);

    // A session cookie Better Auth does not know is no session: the anonymous
    // page, from the cache (ADR 0042). Real sessions: visitor.test.ts.
    for (const cookie of ["cms.session_token=abc", "theme=dark; __Secure-cms.session_token=abc"]) {
      const res = await visit(server, "/about", { cookie });
      expect(res.headers.get("cache-control"), cookie).toBe("public, max-age=0, must-revalidate");
    }
    // A cookie with another name is not a session either.
    await visit(server, "/about", { cookie: "cms.session_token_hint=1; xcms.session_token=1" });
    expect(renders()).toEqual([]);
  });

  it("drops the pages of an author whose name changes, and nothing for their email", async () => {
    const { server, renders } = await site();
    const admin = await signInAdmin(server);
    const actor: Actor = { type: "user", id: admin.userId ?? "", role: "admin" };
    const post = await server.entries.create(
      "posts",
      { values: { title: "Signed" }, status: "published" },
      { actor },
    );
    expect((await visit(server, `/${post.slug}`)).html).toContain("By ");
    renders();
    await server.users.update(actor.id, { email: "renamed@example.com" }, system);
    await visit(server, `/${post.slug}`);
    expect(renders()).toEqual([]);
    await server.users.update(actor.id, { name: "Ada Lovelace" }, system);
    expect((await visit(server, `/${post.slug}`)).html).toContain("By Ada Lovelace");
  });

  it("empties itself when a setting the pages show changes", async () => {
    const { server, renders } = await site();
    await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    await visit(server, "/about");
    renders();
    await server.settings.update({ "media.pdfDisposition": "attachment" }, system);
    await visit(server, "/about");
    expect(renders()).toEqual([]);
    await server.settings.update({ siteName: "Leaf" }, system);
    await visit(server, "/about");
    expect(renders()).toEqual(["en /about"]);
  });
});
