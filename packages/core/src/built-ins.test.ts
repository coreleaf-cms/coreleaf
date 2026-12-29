import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSetting, routeOfEntry, sessionOf, writeSetting } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import {
  moveRenamedSettings,
  PAGES_PLUGIN,
  POSTS_PLUGIN,
  REQUIRED_PLUGINS,
  resolveConfig,
  sharedRoutePatterns,
} from "./built-ins.ts";
import { createEntriesService } from "./entries.ts";
import { ConflictError, MigrationError, ValidationError } from "./errors.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createTermsService } from "./terms.ts";

const system = { actor: SYSTEM_ACTOR };
const notes: CollectionInput = {
  slug: "notes",
  labels: { singular: "Note", plural: "Notes" },
  fields: [{ name: "title", label: "Title", type: "text", required: true }],
};

describe("resolveConfig", () => {
  it("defines no content type of its own: the bundled plugins declare them (ADR 0045)", () => {
    const config = resolveConfig(undefined);
    expect(config.collections).toEqual([]);
    expect(config.taxonomies).toEqual([]);
    expect(config.plugins).toEqual({ packages: [], allowUploads: true, disabled: [] });
    expect(config.warnings).toEqual([]);
    expect(REQUIRED_PLUGINS).toEqual([PAGES_PLUGIN]);
  });

  it("reads posts: false as the posts plugin turned off, with a warning", () => {
    const off = resolveConfig({ posts: false, collections: [notes] });
    expect(off.collections.map((c) => c.slug)).toEqual(["notes"]);
    expect(off.plugins.disabled).toEqual([POSTS_PLUGIN]);
    expect(off.warnings).toEqual([
      `posts: false is deprecated: use plugins: { disabled: ["${POSTS_PLUGIN}"] } in cms.config.ts`,
    ]);
    expect(resolveConfig({ plugins: { disabled: [POSTS_PLUGIN] } }).plugins.disabled).toEqual([
      POSTS_PLUGIN,
    ]);
    expect(() => resolveConfig({ plugins: { disabled: [PAGES_PLUGIN] } })).toThrow(
      /cannot be turned off: the site needs it/,
    );
  });

  it("reads the setting posts.permalink under its new key, with a warning", () => {
    const config = resolveConfig({ settings: { "posts.permalink": "/blog/:slug" } });
    expect(config.settings).toEqual({ [`plugin.${POSTS_PLUGIN}.permalink`]: "/blog/:slug" });
    expect(config.warnings).toEqual([
      `The setting "posts.permalink" is deprecated: use "plugin.${POSTS_PLUGIN}.permalink" in cms.config.ts`,
    ]);
    expect(() =>
      resolveConfig({
        settings: {
          "posts.permalink": "/a/:slug",
          [`plugin.${POSTS_PLUGIN}.permalink`]: "/b/:slug",
        },
      }),
    ).toThrow(/is set too/);
  });

  it("passes the settings the site set, and says where the retired keys moved", () => {
    expect(resolveConfig(undefined).settings).toEqual({});
    expect(resolveConfig({ settings: { "media.pdfDisposition": "inline" } }).settings).toEqual({
      "media.pdfDisposition": "inline",
    });
    expect(() => resolveConfig({ posts: { routing: { pattern: "/blog/:slug" } } })).toThrow(
      /"plugin\.@coreleaf\/plugin-posts\.permalink"/,
    );
    expect(() => resolveConfig({ media: { limits: { maxBytes: 1 } } })).toThrow(
      /"media\.maxBytes"/,
    );
  });

  it("refuses to configure pages or to define a slug of a bundled plugin, posts off or not", () => {
    expect(() => resolveConfig({ pages: { routing: { pattern: "/:slug" } } })).toThrow(
      /declared by the bundled plugin @coreleaf\/plugin-pages/,
    );
    for (const raw of [
      { collections: [{ ...notes, slug: "posts" }] },
      { collections: [{ ...notes, slug: "pages" }] },
      { posts: false, taxonomies: [{ slug: "tags", labels: { singular: "T", plural: "Ts" } }] },
      { taxonomies: [{ slug: "categories", labels: { singular: "C", plural: "Cs" } }] },
    ]) {
      const error = (() => {
        try {
          resolveConfig(raw);
        } catch (caught) {
          return caught;
        }
        return null;
      })();
      expect(error, JSON.stringify(raw)).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues[0]?.message).toMatch(
        /is declared by the bundled plugin @coreleaf\/plugin-(pages|posts): give yours another slug/,
      );
    }
    expect(() => resolveConfig({ collections: [{ ...notes, slug: "Bad" }] })).toThrow(
      ValidationError,
    );
  });

  it("lists collections that share a URL pattern", () => {
    expect(
      sharedRoutePatterns([
        { slug: "pages", pattern: "/:path" },
        { slug: "posts", pattern: "/:slug" },
        { slug: "notes", pattern: "/:slug" },
        { slug: "hidden", pattern: null },
      ]),
    ).toEqual([{ pattern: "/:slug", collections: ["posts", "notes"] }]);
  });
});

describe.each(testDialects())("the stored settings of a renamed key on %s", (dialect) => {
  let test: TestDatabase;
  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("move to the new key once, keeping a value already there", async () => {
    const session = sessionOf(test.database);
    const current = `plugin.${POSTS_PLUGIN}.permalink`;
    await writeSetting(session, "posts.permalink", "/blog/:slug");
    expect(await moveRenamedSettings(session)).toEqual([`"posts.permalink" → "${current}"`]);
    expect(await readSetting(session, current)).toBe("/blog/:slug");
    expect(await readSetting(session, "posts.permalink")).toBeUndefined();
    expect(await moveRenamedSettings(session)).toEqual([]);

    await writeSetting(session, "posts.permalink", "/old/:slug");
    await moveRenamedSettings(session);
    expect(await readSetting(session, current)).toBe("/blog/:slug");
    expect(await readSetting(session, "posts.permalink")).toBeUndefined();
  });
});

describe.each(testDialects())("code definitions on %s", (dialect) => {
  let test: TestDatabase;
  let snapshots: string;
  const logger = { info: vi.fn(), warn: vi.fn() };

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    snapshots = mkdtempSync(join(tmpdir(), "cms-snapshots-"));
    logger.warn.mockClear();
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(snapshots, { recursive: true, force: true });
  });

  async function boot(raw: unknown, extra: { confirmDestructive?: boolean } = {}) {
    const config = resolveConfig(raw);
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: config.collections,
      taxonomies: config.taxonomies,
      singletons: config.singletons,
      logger,
      snapshotDirectory: snapshots,
      ...extra,
    });
    return {
      registry,
      entries: createEntriesService({ database: test.database, registry }),
      terms: createTermsService({ database: test.database, registry }),
    };
  }

  it("applies renamedFrom once, then says it can be removed", async () => {
    const { entries } = await boot({ collections: [notes] });
    const note = await entries.create("notes", { values: { title: "Keep me" } }, system);
    const renamed = {
      ...notes,
      fields: [
        { name: "headline", label: "Headline", type: "text", required: true, renamedFrom: "title" },
      ],
    } as CollectionInput;
    const after = await boot({ collections: [renamed] });
    expect((await after.entries.get("notes", note.id, system)).values).toEqual({
      headline: "Keep me",
    });
    expect(logger.warn).not.toHaveBeenCalled();
    await boot({ collections: [renamed] });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/renamedFrom can be removed/));

    // Both names already stored: renaming one onto the other would lose data.
    const both = {
      ...notes,
      slug: "memos",
      fields: [
        { name: "title", label: "Title", type: "text" },
        { name: "headline", label: "Headline", type: "text" },
      ],
    } as CollectionInput;
    await boot({ collections: [renamed, both] });
    const clash = {
      ...both,
      fields: [{ name: "headline", label: "Headline", type: "text", renamedFrom: "title" }],
    } as CollectionInput;
    await expect(boot({ collections: [renamed, clash] })).rejects.toThrow(/both fields exist/);
  });

  it("needs confirmation to change the URL pattern of published entries", async () => {
    const { entries } = await boot({ collections: [notes] });
    const note = await entries.create(
      "notes",
      { values: { title: "First" }, status: "published" },
      system,
    );
    expect((await routeOfEntry(sessionOf(test.database), note.id))?.path).toBe("/notes/first");
    const moved = { ...notes, routing: { pattern: "/n/:slug" } };
    await expect(boot({ collections: [moved] })).rejects.toBeInstanceOf(MigrationError);
    expect((await routeOfEntry(sessionOf(test.database), note.id))?.path).toBe("/notes/first");
    await boot({ collections: [moved] }, { confirmDestructive: true });
    expect((await routeOfEntry(sessionOf(test.database), note.id))?.path).toBe("/n/first");
  });

  it("previews and confirms a pattern change of a runtime collection", async () => {
    const { registry, entries } = await boot({});
    await registry.collections.create(notes, system);
    await entries.create("notes", { values: { title: "A" }, status: "published" }, system);
    await entries.create("notes", { values: { title: "Hello" }, status: "published" }, system);
    await registry.collections.create(
      { ...notes, slug: "memos", routing: { pattern: "/:slug" } },
      system,
    );
    await entries.create("memos", { values: { title: "Hello" }, status: "published" }, system);
    const next = { ...notes, routing: { pattern: "/:slug" } };
    const dry = await registry.collections.update("notes", next, system);
    expect(dry).toMatchObject({
      status: "needsConfirmation",
      routes: { changed: 2, suffixed: 1, conflicts: [] },
    });
    const applied = await registry.collections.update("notes", next, { ...system, confirm: true });
    expect(applied.status).toBe("applied");
    const slugs = (await entries.list("notes", {}, system)).items.map((e) => e.slug).sort();
    expect(slugs).toEqual(["a", "hello-2"]);

    // A hand-written slug that would collide refuses the change, even confirmed.
    await registry.collections.create(
      { ...notes, slug: "docs", routing: { pattern: "/n/:slug" } },
      system,
    );
    await entries.create(
      "docs",
      { values: { title: "X" }, status: "published", slug: "x" },
      system,
    );
    await entries.create(
      "notes",
      { values: { title: "X" }, status: "published", slug: "x" },
      system,
    );
    await expect(
      registry.collections.update(
        "notes",
        { ...notes, routing: { pattern: "/n/:slug" } },
        { ...system, confirm: true },
      ),
    ).rejects.toThrow(ConflictError);
  });
});
