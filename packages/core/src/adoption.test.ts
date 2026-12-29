import { join } from "node:path";
import { getPlugin, listDefinitions, routeOfEntry, sessionOf } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { adoptBundledDefinitions } from "./adoption.ts";
import { categories, pages, posts, tags } from "./built-ins.ts";
import { createEntriesService } from "./entries.ts";
import { type DiscoveredPlugin, discoverPlugins } from "./plugin-discovery.ts";
import { temporaryFolders, writePlugin } from "./plugin-fixtures.test-data.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createTermsService } from "./terms.ts";

const system = { actor: SYSTEM_ACTOR };
const quiet = { info: () => {}, warn: () => {} };
const PAGES = "@test/pages";
const POSTS = "@test/posts";

describe.each(testDialects())("the adoption of the built-in definitions on %s", (dialect) => {
  let test: TestDatabase;
  const folders = temporaryFolders("cms-adoption-");
  let dir: string;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    dir = folders.create();
  });
  afterEach(async () => {
    await test.dispose();
    folders.dispose();
  });

  /** The bundled plugins as 5a-3 ships them: the definitions of before, declared. */
  function bundled(options: { bundled?: boolean } = {}): DiscoveredPlugin[] {
    const pagesDir = writePlugin(join(dir, "pages"), PAGES, {
      manifest: { permissions: { "content:define": { slugs: ["pages"] } }, collections: [pages] },
    });
    const postsDir = writePlugin(join(dir, "posts"), POSTS, {
      manifest: {
        permissions: {
          "content:define": { slugs: ["posts", "categories", "tags"] },
          settings: true,
        },
        settings: [{ name: "permalink", label: "Permalink", type: "text", default: "/:slug" }],
        taxonomies: [categories, tags],
        collections: [{ ...posts(), routing: { pattern: { setting: "permalink" } } }],
      },
    });
    const folders = [pagesDir, postsDir];
    return discoverPlugins({
      bundled: options.bundled === false ? [] : folders,
      packages: options.bundled === false ? folders : [],
      siteDir: dir,
      coreVersion: "0.3.0",
    });
  }

  /** A site of phase 3: the core defined pages, posts, categories and tags. */
  async function phase3() {
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [pages, posts("/blog/:slug")],
      taxonomies: [categories, tags],
      logger: quiet,
    });
    const entries = createEntriesService({ database: test.database, registry });
    const post = await entries.create(
      "posts",
      { values: { title: "Hello" }, status: "published" },
      system,
    );
    const page = await entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      system,
    );
    await createTermsService({ database: test.database, registry }).create(
      "categories",
      { name: "News" },
      system,
    );
    return { post, page };
  }

  it("gives the bundled plugins their definitions, with entries, routes and terms as they were", async () => {
    const { post, page } = await phase3();
    const discovered = bundled();
    const adopted = await adoptBundledDefinitions({ database: test.database, discovered });
    expect(adopted).toEqual(
      expect.arrayContaining([
        { plugin: PAGES, kind: "collection", slug: "pages" },
        { plugin: POSTS, kind: "collection", slug: "posts" },
        { plugin: POSTS, kind: "taxonomy", slug: "categories" },
        { plugin: POSTS, kind: "taxonomy", slug: "tags" },
      ]),
    );
    expect(adopted).toHaveLength(4);
    for (const name of [PAGES, POSTS]) {
      expect(await getPlugin(test.database, name)).toMatchObject({ status: "active" });
    }
    const session = sessionOf(test.database);
    expect(
      (await listDefinitions(session, "collection")).map(({ slug, source, owner }) => ({
        slug,
        source,
        owner,
      })),
    ).toEqual([
      { slug: "pages", source: "plugin", owner: PAGES },
      { slug: "posts", source: "plugin", owner: POSTS },
    ]);

    // The next boot: nothing in code, the plugins' definitions as stored.
    const registry = await createSchemaRegistry({
      database: test.database,
      pluginDefinitions: new Map(
        discovered.flatMap((plugin) =>
          plugin.name === null || plugin.manifest === null
            ? []
            : [
                [
                  plugin.name,
                  {
                    collections: plugin.manifest.collections,
                    taxonomies: plugin.manifest.taxonomies,
                    singletons: plugin.manifest.singletons,
                  },
                ] as const,
              ],
        ),
      ),
      logger: quiet,
    });
    expect(registry.collections.get("posts")).toMatchObject({ source: "plugin", owner: POSTS });
    expect(registry.detached()).toEqual([]);
    expect((await routeOfEntry(session, post.id))?.path).toBe("/blog/hello");
    expect((await routeOfEntry(session, page.id))?.path).toBe("/about");

    // Done once: the next boot has nothing to adopt.
    expect(await adoptBundledDefinitions({ database: test.database, discovered })).toEqual([]);
  });

  it("installs a plugin turned off in cms.config.ts inactive, adopting its definitions all the same", async () => {
    await phase3();
    await adoptBundledDefinitions({
      database: test.database,
      discovered: bundled(),
      disabled: new Set([POSTS]),
    });
    expect(await getPlugin(test.database, POSTS)).toMatchObject({ status: "inactive" });
    expect(
      (await listDefinitions(sessionOf(test.database), "taxonomy")).map((row) => row.owner),
    ).toEqual([POSTS, POSTS]);
  });

  it("adopts nothing for a plugin that is not bundled, nor what the admin created", async () => {
    await phase3();
    expect(
      await adoptBundledDefinitions({
        database: test.database,
        discovered: bundled({ bundled: false }),
      }),
    ).toEqual([]);
    expect(await getPlugin(test.database, POSTS)).toBeNull();

    // A runtime definition with a slug a bundled plugin declares is the admin's.
    const fresh = await openTestDatabase(dialect);
    try {
      const registry = await createSchemaRegistry({ database: fresh.database, logger: quiet });
      await registry.collections.create(
        {
          ...posts(),
          routing: { pattern: "/:slug" },
          supports: { revisions: true, drafts: true, taxonomies: [] },
        },
        system,
      );
      expect(
        await adoptBundledDefinitions({ database: fresh.database, discovered: bundled() }),
      ).toEqual([]);
      expect(await getPlugin(fresh.database, POSTS)).toBeNull();
    } finally {
      await fresh.dispose();
    }
  });
});
