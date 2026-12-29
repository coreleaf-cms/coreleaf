import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  categories,
  createConfigService,
  createEntriesService,
  createMenusService,
  createSchemaRegistry,
  createSettingsRegistry,
  createTermsService,
  pages,
  posts,
  SYSTEM_ACTOR,
  tags,
} from "@coreleaf/core";
import {
  createDatabase,
  parseDatabaseUrl,
  readSetting,
  sessionOf,
  writeSetting,
} from "@coreleaf/db";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { bootTestServer, signInAdmin } from "./test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };
const quiet = { info: () => {}, warn: () => {} };
const PERMALINK = "plugin.@coreleaf/plugin-posts.permalink";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/**
 * A database as a site of phase 3 left it: pages, posts, categories and tags
 * defined by the core, a custom permalink, a term and a menu. Returns its URL
 * and the config export of that site.
 */
async function phase3Site() {
  const folder = mkdtempSync(join(tmpdir(), "cms-phase3-"));
  folders.push(folder);
  const url = `sqlite:${join(folder, "cms.db")}`;
  const database = createDatabase(parseDatabaseUrl(url));
  await database.migrate();
  try {
    const registry = await createSchemaRegistry({
      database,
      collections: [pages, posts("/blog/:slug")],
      taxonomies: [categories, tags],
      logger: quiet,
    });
    const entries = createEntriesService({ database, registry });
    const post = await entries.create(
      "posts",
      { values: { title: "Hello" }, status: "published" },
      system,
    );
    const about = await entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    const news = await createTermsService({ database, registry }).create(
      "categories",
      { name: "News" },
      system,
    );
    const menu = await createMenusService({ database, registry }).create(
      {
        name: "Main",
        items: [
          { key: "post", target: { kind: "entry", entryId: post.id } },
          { key: "about", target: { kind: "entry", entryId: about.id } },
        ],
      },
      system,
    );
    await writeSetting(sessionOf(database), "posts.permalink", "/blog/:slug");
    // Its settings as phase 3 had them: the core's, with the permalink.
    const settings = createSettingsRegistry({
      definitions: [{ key: "posts.permalink", schema: z.string(), default: "/:slug" }],
    });
    const exported = await createConfigService({ database, registry, settings, env: {} }).snapshot(
      system,
    );
    return { url, post, about, news, menu, exported: exported.files };
  } finally {
    await database.close();
  }
}

describe("a site of phase 3, upgraded to the bundled pages and posts plugins (ADR 0045)", () => {
  it("keeps its entries, URLs, terms, menus and permalink, and exports the same config but the permalink's key", async () => {
    const before = await phase3Site();
    const server = await bootTestServer({ CMS_DATABASE_URL: before.url });

    // The definitions are the plugins' now, nothing else changed.
    expect(server.registry.collections.get("posts")).toMatchObject({
      source: "plugin",
      owner: "@coreleaf/plugin-posts",
      collection: { routing: { pattern: "/blog/:slug", setting: "permalink" } },
    });
    expect(server.registry.collections.get("pages")).toMatchObject({
      source: "plugin",
      owner: "@coreleaf/plugin-pages",
    });
    expect(server.registry.detached()).toEqual([]);
    for (const path of ["/blog/hello", "/about"]) {
      expect((await server.app.request(`http://localhost:3000${path}`)).status, path).toBe(200);
    }
    expect((await server.app.request("http://localhost:3000/news")).status).not.toBe(200);
    // Posts are the site's index by their plugin's role (ADR 0046): the feed lists them.
    const feed = await server.app.request("http://localhost:3000/feed.xml");
    expect(feed.status).toBe(200);
    expect(await feed.text()).toContain("/blog/hello");

    // The permalink moved to the plugin's setting, with its value.
    const session = sessionOf(server.database);
    expect(await readSetting(session, PERMALINK)).toBe("/blog/:slug");
    expect(await readSetting(session, "posts.permalink")).toBeUndefined();

    const admin = await signInAdmin(server);
    const term = await admin.get<{ name: string }>(
      `/api/taxonomies/categories/terms/${before.news.id}`,
    );
    expect(term.body).toMatchObject({ name: "News" });
    const menu = await admin.get<{ items: { target: unknown }[] }>(`/api/menus/${before.menu.id}`);
    expect(menu.body.items.map((item) => item.target)).toEqual([
      { kind: "entry", entryId: before.post.id },
      { kind: "entry", entryId: before.about.id },
    ]);

    // The config export: the same files, the settings the same but the permalink's key.
    const after = (await server.config.snapshot(system)).files;
    expect([...after.keys()]).toEqual([...before.exported.keys()]);
    const settingsOf = (files: ReadonlyMap<string, string>) =>
      (JSON.parse(files.get("settings.json") ?? "{}") as { settings: Record<string, unknown> })
        .settings;
    const old = settingsOf(before.exported);
    const now = settingsOf(after);
    expect(now["posts.permalink"]).toBeUndefined();
    expect(now[PERMALINK]).toBe(old["posts.permalink"]);
    for (const [key, value] of Object.entries(old)) {
      if (key !== "posts.permalink") expect(now[key], key).toEqual(value);
    }
  });
});
