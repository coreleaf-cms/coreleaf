import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { PluginContext } from "@coreleaf/plugin-kit";
import { describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";
import type { RenderedPage } from "./pipeline.ts";

const system = { actor: SYSTEM_ACTOR };

/** What the fixture's module keeps where the test can reach it. */
interface Notes {
  texts: Map<string, string>;
  loads: number;
  context?: PluginContext;
}
const notes = () => (globalThis as { cmsNotes?: Notes }).cmsNotes as Notes;

/** A plugin whose `note` block loads its text from the plugin's data (ADR 0036). */
function notesSite(theme?: Readonly<Record<string, string>>) {
  const folder = testFolder();
  if (theme !== undefined) {
    for (const [path, text] of Object.entries(theme)) {
      mkdirSync(dirname(join(folder, "theme", path)), { recursive: true });
      writeFileSync(join(folder, "theme", path), text);
    }
  }
  const dir = join(folder, "notes");
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/notes", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/notes",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Notes" },
      namespace: "acme-notes",
      blocks: {
        note: {
          label: { label: "Note" },
          attrs: [{ name: "key", label: "Note", type: "text", required: true }],
        },
      },
    }),
  );
  const preact = JSON.stringify(import.meta.resolve("preact"));
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { h } from ${preact};
globalThis.cmsNotes = { texts: new Map([["a", "Alpha"], ["mine", "Only yours"]]), loads: 0 };
export default {
  activate(context) {
    globalThis.cmsNotes.context = context;
  },
  blocks: {
    note: {
      async load(attrs, ctx) {
        globalThis.cmsNotes.loads += 1;
        if (attrs.key === "boom") throw new Error("the table is gone");
        if (attrs.key === "slow") await new Promise((done) => setTimeout(done, 1500));
        if (attrs.key === "mine") ctx.private();
        ctx.tag("note:" + attrs.key);
        return {
          text: globalThis.cmsNotes.texts.get(attrs.key) ?? "",
          page: ctx.page.path,
          map: ctx.site.mapLinkTemplate,
        };
      },
      render: ({ data, appearance }) =>
        h(
          "p",
          { class: "note", "data-map": data.map, "data-appearance": appearance },
          data.text + " @ " + data.page,
        ),
      fallback: () => h("p", { class: "note-fallback" }, "Unavailable"),
    },
  },
};
`,
  );
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({
      plugins: { packages: ["./notes"] },
      ...(theme !== undefined && {
        themes: ["./theme"],
        settings: { "theme.active": "theme-global" },
      }),
    })};\n`,
  );
  return { CMS_SITE_DIR: folder };
}

const doc = (...ids: string[]) => ({
  type: "doc",
  version: 1,
  content: ids.map((id) => ({ type: "acme-notes/note", attrs: { key: id } })),
});

async function site(theme?: Readonly<Record<string, string>>) {
  const rendered: RenderedPage[] = [];
  const warnings: string[] = [];
  const server = await bootTestServer(notesSite(theme), {
    onRendered: (page) => rendered.push(page),
    logger: { info: () => {}, warn: (message: string) => warnings.push(message), error: () => {} },
  });
  for (const step of ["install", "approve", "activate"] as const) {
    await server.plugins[step]("@acme/notes", system);
  }
  const page = async (title: string, ...ids: string[]) =>
    (
      await server.entries.create(
        "pages",
        { values: { title, body: doc(...ids) }, status: "published" },
        system,
      )
    ).slug;
  const visit = async (slug: string) => (await server.app.request(`/${slug}`)).text();
  const renders = () => rendered.splice(0);
  return { server, page, visit, renders, warnings };
}

describe("a block's load phase (ADR 0036)", () => {
  it("gives the render what it loaded, once per set of attrs, and tags the page with what it read", async () => {
    const { page, visit, renders } = await site();
    const slug = await page("Notes", "a", "a");
    const before = notes().loads;
    const html = await visit(slug);
    expect(
      html.match(/<p class="note" data-map="[^"]+" data-appearance="\d">Alpha @ \/notes<\/p>/g),
    ).toHaveLength(2);
    expect(notes().loads - before).toBe(1);
    const [first] = renders();
    expect(first?.tags).toEqual(
      expect.arrayContaining(["plugin:@acme/notes", "plugin:@acme/notes:note:a"]),
    );
    // Stored: the next visit loads and renders nothing.
    await visit(slug);
    expect(renders()).toHaveLength(0);
    expect(notes().loads - before).toBe(1);
  });

  it("drops the pages of a tag the plugin invalidates", async () => {
    const { page, visit, renders } = await site();
    const slug = await page("Notes", "a");
    await visit(slug);
    notes().texts.set("a", "Beta");
    expect(await visit(slug)).toContain("Alpha");
    notes().context?.pages.invalidate("note:a");
    const beta = await visit(slug);
    expect(beta).toContain("Beta @ /notes");
    // The site's public data, without a permission: the map link of the core (ADR 0034).
    expect(beta).toContain('data-map="https://www.openstreetmap.org/');
    expect(renders()).toHaveLength(2);
  });

  it("shows the fallback and keeps the page out of the cache when a load fails or times out", async () => {
    const { page, visit, renders, warnings } = await site();
    const failing = await page("Failing", "boom");
    expect(await visit(failing)).toContain('<p class="note-fallback">Unavailable</p>');
    const slow = await page("Slow", "slow");
    const started = Date.now();
    expect(await visit(slow)).toContain('<p class="note-fallback">Unavailable</p>');
    expect(Date.now() - started).toBeLessThan(1400);
    await visit(failing);
    expect(renders()).toHaveLength(3);
    expect(warnings.join("\n")).toMatch(
      /"acme-notes\/note" of "@acme\/notes" on \/failing shows its fallback: its load failed: the table is gone/,
    );
    expect(warnings.join("\n")).toMatch(
      /on \/slow shows its fallback: its load failed: it did not answer within 1 s/,
    );
  });

  it("never stores a page a load declared private", async () => {
    const { page, visit, renders } = await site();
    const slug = await page("Mine", "mine");
    expect(await visit(slug)).toContain("Only yours");
    await visit(slug);
    expect(renders()).toHaveLength(2);
  });
});

/**
 * A Liquid theme whose layout shows a singleton's rich text and an entry's
 * body, as a footer: content every page of the site shows (ADR 0036, amended).
 */
const GLOBAL_THEME: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({ name: "theme-global", version: "1.0.0" }),
  "theme.json": JSON.stringify({ engines: { cms: ">=0.1.0" } }),
  "layout.liquid": [
    '{% data %}{ "footer": { "singleton": "footer" }, "promo": { "entry": "pages", "slug": "promo" } }{% enddata %}',
    "<main>{{ content }}</main>",
    '<footer>{{ footer.fields.note }}{{ footer.fields.more }}<div class="promo">{{ promo.body }}</div></footer>',
  ].join(""),
  "templates/index.liquid": "<h1>{{ page.title }}</h1>{{ page.body }}",
  "templates/404.liquid": "<h1>Not here</h1>",
};

async function globalSite() {
  const found = await site(GLOBAL_THEME);
  await found.server.registry.singletons.create(
    {
      slug: "footer",
      label: "Footer",
      fields: [
        { name: "note", label: "Note", type: "richText" },
        { name: "more", label: "More", type: "richText" },
        { name: "hidden", label: "Hidden", type: "richText", public: false },
      ],
    },
    system,
  );
  const admin = await signInAdmin(found.server);
  const footer = async (values: Record<string, unknown>) => {
    const saved = await admin.request("PUT", "/api/singletons/footer", { values });
    expect(saved.status).toBe(200);
  };
  return { ...found, footer, admin };
}

const stats = (server: Awaited<ReturnType<typeof site>>["server"]) =>
  server.pageCache.stats() ?? { hits: 0, misses: 0, entries: 0 };

describe("blocks in content every page shows (ADR 0036, amended)", () => {
  it("loads a block of the layout's singleton on an entry, a listing, a term and the 404, and stores the pages", async () => {
    const { server, page, visit, footer, admin } = await globalSite();
    await footer({ note: doc("a") });
    const slug = await page("Hello");
    const news = await admin.post<{ slug: string }>("/api/taxonomies/categories/terms", {
      name: "News",
    });
    for (const path of [`/${slug}`, "/", `/categories/${news.body.slug}`, "/nowhere"]) {
      const res = await server.app.request(path);
      expect(await res.text()).toMatch(/<footer><p class="note"[^>]*>Alpha @ /);
    }
    // Stored: a second visit of each is a hit, the load does not run again.
    const before = notes().loads;
    const { hits } = stats(server);
    await visit(slug);
    expect(stats(server).hits).toBe(hits + 1);
    expect(notes().loads).toBe(before);
  });

  it("follows a change of the singleton and of what the block loaded on every page that shows it", async () => {
    const { server, page, visit, footer } = await globalSite();
    await footer({ note: doc("a") });
    const one = await page("One");
    const two = await page("Two");
    expect(await visit(one)).toContain("Alpha @ /one");
    expect(await visit(two)).toContain("Alpha @ /two");
    notes().texts.set("a", "Beta");
    notes().context?.pages.invalidate("note:a");
    expect(await visit(one)).toContain("Beta @ /one");
    expect(await visit(two)).toContain("Beta @ /two");
    await footer({ note: doc("mine") });
    expect(await visit(one)).toContain("Only yours @ /one");
    void server;
  });

  it("loads a block once when it shows in the entry and in the footer, each showing numbered", async () => {
    const { page, visit, footer } = await globalSite();
    await footer({ note: doc("a"), more: doc("a") });
    const slug = await page("Both", "a");
    const before = notes().loads;
    const html = await visit(slug);
    expect(notes().loads - before).toBe(1);
    // The order is the render's; what matters is that no two showings share a number.
    expect([...html.matchAll(/data-appearance="(\d+)"/g)].map((m) => m[1]).sort()).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  it("loads the blocks of an entry the layout queries, never of a draft nor of an internal field", async () => {
    const { server, visit, footer, page } = await globalSite();
    await footer({ hidden: doc("boom") });
    const promo = await server.entries.create(
      "pages",
      { values: { title: "Promo", body: doc("a") }, status: "draft" },
      system,
    );
    const slug = await page("Plain");
    const before = notes().loads;
    const draft = await visit(slug);
    expect(draft).not.toContain('class="note');
    expect(notes().loads).toBe(before);
    await server.entries.update("pages", promo.id, { status: "published" }, system);
    expect(await visit(slug)).toContain('<div class="promo"><p class="note"');
    expect(notes().loads).toBe(before + 1);
  });

  it("shows the fallback of a failing block in the footer, keeps the page out of the cache, and System says where", async () => {
    const { server, page, visit, footer, renders } = await globalSite();
    await footer({ note: doc("boom") });
    const slug = await page("Hello");
    expect(await visit(slug)).toContain('<footer><p class="note-fallback">Unavailable</p>');
    await visit(slug);
    expect(renders()).toHaveLength(2);
    const notice = server.pageNotices.entries().find((entry) => entry.code === "block_fallback");
    expect(notice?.message).toBe(
      'The block "acme-notes/note" of "@acme/notes" in singleton:footer (field note), shown by the layout, shows its fallback: its load failed',
    );
    expect(notice?.count).toBe(2);
  });

  it("runs thirty loads a page at most: past them, the fallback, no cache, and System says why", async () => {
    const { server, page, visit, renders } = await site();
    const keys = Array.from({ length: 31 }, (_, index) => `k${index}`);
    const slug = await page("Many", ...keys);
    const before = notes().loads;
    const html = await visit(slug);
    expect(notes().loads - before).toBe(30);
    expect(html.match(/class="note-fallback"/g)).toHaveLength(1);
    await visit(slug);
    expect(renders()).toHaveLength(2);
    expect(
      server.pageNotices.entries().find((entry) => entry.code === "block_fallback")?.message,
    ).toMatch(/shows its fallback: the page has more blocks to load than it may \(30\)/);
  });

  it("says in System that a personal block of the layout keeps every page out of the cache", async () => {
    const { server, page, visit, footer, renders } = await globalSite();
    await footer({ note: doc("mine") });
    const slug = await page("Hello");
    await visit(slug);
    await visit(slug);
    expect(renders()).toHaveLength(2);
    expect(
      server.pageNotices.entries().find((entry) => entry.code === "block_private_layout")?.message,
    ).toMatch(
      /in singleton:footer \(field note\), shown by the layout, keeps pages out of the cache/,
    );
  });
});
