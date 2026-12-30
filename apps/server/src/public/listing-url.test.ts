// `page.listing_url` (0.6.1): the page that lists an entry's collection, by
// the collection's role (ADR 0046) and the Reading settings; loaded only
// when the theme's files read it, and kept current in the page cache.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { sqliteStatementsOf } from "@coreleaf/db/testing";
import { describe, expect, it } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };
const LINK =
  '<a class="all" href="{{ page.listing_url }}">all</a>{% if page.listing_url == nil %}<p>none</p>{% endif %}';

/** A Liquid theme whose entries show their listing's link, or `plain` ones that do not. */
async function boot(plain = false): Promise<Server> {
  const folder = testFolder();
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "theme-listing", version: "1.0.0" }),
    "theme.json": JSON.stringify({ engines: { cms: ">=0.1.0" } }),
    "templates/index.liquid": "<h1>{{ page.title }}</h1>",
    "templates/single.liquid": plain
      ? "<h1>{{ page.title }}</h1>"
      : `<h1>{{ page.title }}</h1>${LINK}`,
    "templates/page.liquid": `<h1>{{ page.title }}</h1>${LINK}`,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, "theme", path)), { recursive: true });
    writeFileSync(join(folder, "theme", path), text);
  }
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ themes: ["./theme"], settings: { "theme.active": "theme-listing" } })};\n`,
  );
  const server = await bootTestServer({ CMS_SITE_DIR: folder });
  await server.registry.collections.create(
    {
      slug: "recipes",
      labels: { singular: "Recipe", plural: "Recipes" },
      archive: true,
      fields: [{ name: "title", label: "Title", type: "text", required: true }],
    },
    system,
  );
  return server;
}

const publish = (server: Server, collection: string, title: string) =>
  server.entries.create(collection, { values: { title }, status: "published" }, system);

async function linkOf(server: Server, path: string): Promise<string | null> {
  const res = await server.app.request(path);
  expect(res.status).toBe(200);
  const html = await res.text();
  if (html.includes("<p>none</p>")) return null;
  return /class="all" href="([^"]*)"/.exec(html)?.[1] ?? "";
}

describe("page.listing_url", () => {
  it("is `/` for a post while the front page lists the posts, the archive for another collection, nil for pages", async () => {
    const server = await boot();
    const post = await publish(server, "posts", "First light");
    const recipe = await publish(server, "recipes", "Bread");
    const page = await publish(server, "pages", "About");
    expect(await linkOf(server, `/${post.slug}`)).toBe("/");
    expect(await linkOf(server, `/recipes/${recipe.slug}`)).toBe("/recipes");
    expect(await linkOf(server, `/${page.slug}`)).toBeNull();
  });

  it("is the posts page with a static front page, nil without one, and follows its renaming in the cache", async () => {
    const server = await boot();
    const post = await publish(server, "posts", "First light");
    const home = await publish(server, "pages", "Home");
    const journal = await publish(server, "pages", "Journal");
    await server.settings.update({ "reading.frontPage": home.id }, system);
    expect(await linkOf(server, `/${post.slug}`)).toBeNull();

    await server.settings.update({ "reading.postsPage": journal.id }, system);
    expect(await linkOf(server, `/${post.slug}`)).toBe(`/${journal.slug}`);
    // Cached now: renaming the posts page changes the link.
    expect(await linkOf(server, `/${post.slug}`)).toBe(`/${journal.slug}`);
    const current = await server.entries.get("pages", journal.id, system);
    await server.entries.update(
      "pages",
      journal.id,
      { slug: "notebook", expectedVersion: current.version },
      system,
    );
    expect(await linkOf(server, `/${post.slug}`)).toBe("/notebook");
  });

  it("costs nothing to a template that does not read it", async () => {
    const reading = await boot();
    const plain = await boot(true);
    for (const server of [reading, plain]) {
      const home = await publish(server, "pages", "Home");
      const journal = await publish(server, "pages", "Journal");
      await server.settings.update(
        { "reading.frontPage": home.id, "reading.postsPage": journal.id },
        system,
      );
    }
    const count = async (server: Server) => {
      const post = await publish(server, "posts", "First light");
      server.pageCache.clear();
      const { statements } = await sqliteStatementsOf(async () => {
        await server.app.request(`/${post.slug}`);
      });
      return statements.length;
    };
    expect(await count(plain)).toBeLessThan(await count(reading));
  });
});
