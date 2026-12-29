import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireLease,
  describeCollection,
  readSetting,
  sessionOf,
  writeSetting,
} from "@coreleaf/db";
import {
  executeTestStatement,
  openTestDatabase,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import {
  type CollectionInput,
  DEFAULT_MAP_URL_TEMPLATE,
  MEDIA_MIME_TYPES,
  type SingletonInput,
  type TaxonomyInput,
} from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { SYSTEM_ACTOR } from "./access.ts";
import { type ConfigFiles, type ConfigService, createConfigService } from "./config.ts";
import { createEntriesService } from "./entries.ts";
import { ConfigInvalidError, ConflictError } from "./errors.ts";
import { writeLocaleSettings } from "./locales.ts";
import { DEFAULT_MAX_UPLOAD_BYTES } from "./media.ts";
import { createSchemaRegistry, ImportFailedError, type SchemaRegistry } from "./registry.ts";
import { BUILT_IN_SETTINGS, createSettingsRegistry, type SettingDefinition } from "./settings.ts";

const system = { actor: SYSTEM_ACTOR };
const quiet = { info: () => {}, warn: () => {} };

const RENAMED = "plugin.@coreleaf/plugin-posts.permalink";
const testSettings: SettingDefinition[] = [
  { key: "siteTitle", schema: z.string().min(1), default: "My site" },
  { key: "smtp.password", schema: z.never(), secret: { required: true, env: "SMTP_PASSWORD" } },
];

const fromCode: CollectionInput = {
  slug: "events",
  labels: { singular: "Event", plural: "Events" },
  fields: [{ name: "title", label: "Title", type: "text" }],
};
/** Authors and books reference each other, and books reference themselves. */
const authors: CollectionInput = {
  slug: "authors",
  labels: { singular: "Author", plural: "Authors" },
  fields: [
    { name: "name", label: "Name", type: "text", required: true },
    { name: "books", label: "Books", type: "relation", to: "books", multiple: true },
  ],
};
const books: CollectionInput = {
  slug: "books",
  labels: { singular: "Book", plural: "Books" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "writer", label: "Writer", type: "relation", to: "authors" },
    { name: "sequel", label: "Sequel", type: "relation", to: "books" },
    { name: "website", label: "Website", type: "url" },
    { name: "email", label: "Email", type: "email" },
    { name: "location", label: "Location", type: "location", filterable: true },
  ],
  supports: { taxonomies: ["genres"] },
};
const genres: TaxonomyInput = {
  slug: "genres",
  labels: { singular: "Genre", plural: "Genres" },
  hierarchical: true,
};
const shop: SingletonInput = {
  slug: "shop",
  label: "Shop",
  fields: [{ name: "phone", label: "Phone", type: "text" }],
};

describe.each(testDialects())("config import on %s", (dialect) => {
  const databases: TestDatabase[] = [];
  let dir: string;

  interface Site {
    test: TestDatabase;
    registry: SchemaRegistry;
    config: ConfigService;
  }

  async function site(
    options: { locked?: Record<string, unknown>; lockWaitMs?: number; renamed?: boolean } = {},
  ): Promise<Site> {
    const test = await openTestDatabase(dialect);
    databases.push(test);
    return reopen(test, options);
  }

  async function reopen(
    test: TestDatabase,
    options: { locked?: Record<string, unknown>; lockWaitMs?: number; renamed?: boolean } = {},
  ): Promise<Site> {
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [fromCode],
      snapshotDirectory: dir,
      logger: quiet,
      lockWaitMs: options.lockWaitMs,
    });
    const config = createConfigService({
      database: test.database,
      registry,
      settings: createSettingsRegistry({
        definitions:
          options.renamed === true
            ? [
                ...testSettings,
                { key: RENAMED, schema: z.string().startsWith("/"), default: "/:slug" },
              ]
            : testSettings,
        locked: options.locked,
      }),
      env: { SMTP_PASSWORD: "x" },
      renamedSettings: { "posts.permalink": RENAMED },
    });
    return { test, registry, config };
  }

  /** A site with runtime definitions and settings, exported. */
  async function source(): Promise<{ site: Site; files: ConfigFiles }> {
    const a = await site();
    // Created one by one, the cycle needs books first without its author.
    await a.registry.taxonomies.create(genres, system);
    await a.registry.singletons.create(shop, system);
    await a.registry.collections.create(
      { ...books, fields: books.fields.filter((f) => f.name !== "writer") },
      system,
    );
    await a.registry.collections.create(authors, system);
    await a.registry.collections.update("books", books, system);
    const session = sessionOf(a.test.database);
    // Every built-in setting stored, so importing the files back changes nothing.
    for (const { key, default: value } of BUILT_IN_SETTINGS) {
      if (value !== undefined) await writeSetting(session, key, value);
    }
    await writeLocaleSettings(session, { defaultLocale: "en", enabledLocales: ["en"] });
    await writeSetting(session, "siteTitle", "Bookshop");
    await writeSetting(session, "smtp.password", { $env: "SMTP_PASSWORD" });
    const { files } = await a.config.snapshot(system);
    return { site: a, files };
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cms-import-"));
  });
  afterEach(async () => {
    await Promise.all(databases.splice(0).map((d) => d.dispose()));
    rmSync(dir, { recursive: true, force: true });
  });

  it("round-trips: export, import into a fresh database, export the same bytes", async () => {
    const { files } = await source();
    expect([...files.keys()]).toEqual([
      "collections/authors.json",
      "collections/books.json",
      "settings.json",
      "singletons/shop.json",
      "taxonomies/genres.json",
    ]);
    const b = await site();
    const result = await b.config.import(files, system);
    expect(result.status).toBe("applied");
    expect(result.snapshot).not.toBeNull();
    expect(result.items.map((i) => `${i.action} ${i.kind} ${i.slug}`)).toEqual([
      "create taxonomy genres",
      "create singleton shop",
      "create collection authors",
      "create collection books",
    ]);
    expect(result.settings).toEqual([
      { key: "defaultLocale", from: null, to: "en" },
      { key: "enabledLocales", from: null, to: ["en"] },
      { key: "maps.urlTemplate", from: null, to: DEFAULT_MAP_URL_TEMPLATE },
      { key: "media.allowedMimeTypes", from: null, to: [...MEDIA_MIME_TYPES] },
      { key: "media.maxBytes", from: null, to: DEFAULT_MAX_UPLOAD_BYTES },
      { key: "media.pdfDisposition", from: null, to: "attachment" },
      { key: "reading.discourageSearchEngines", from: null, to: false },
      { key: "reading.frontPage", from: null, to: "posts" },
      { key: "reading.perPage", from: null, to: 10 },
      { key: "reading.postsPage", from: null, to: null },
      { key: "site.icon", from: null, to: null },
      { key: "site.logo", from: null, to: null },
      { key: "site.social", from: null, to: [] },
      { key: "site.tagline", from: null, to: "" },
      { key: "site.timeZone", from: null, to: "UTC" },
      { key: "siteTitle", from: null, to: "Bookshop" },
      { key: "smtp.password", from: null, to: { $env: "SMTP_PASSWORD" } },
      { key: "theme.active", from: null, to: "@coreleaf/theme-base" },
    ]);
    const again = await b.config.snapshot(system);
    expect([...again.files]).toEqual([...files]);
    expect((await b.config.status(system)).drift).toBe(false);

    // A restarted server sees the same definitions.
    const restarted = await reopen(b.test);
    expect([...(await restarted.config.snapshot(system)).files]).toEqual([...files]);
  });

  it("imports circular references in one go, including a collection that references itself", async () => {
    const b = await site();
    const files = new Map([
      ["collections/authors.json", JSON.stringify({ formatVersion: 1, collection: authors })],
      ["collections/books.json", JSON.stringify({ formatVersion: 1, collection: books })],
      ["taxonomies/genres.json", JSON.stringify({ formatVersion: 1, taxonomy: genres })],
    ]);
    expect((await b.config.import(files, system)).status).toBe("applied");
    expect(b.registry.collections.get("books")?.collection.fields).toHaveLength(6);
    // A reference to a collection that will not exist is still refused.
    const c = await site();
    const missing = await c.config
      .import(new Map([...files].filter(([p]) => !p.includes("authors"))), system)
      .catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(ConfigInvalidError);
    expect((missing as ConfigInvalidError).files.map((p) => p.file)).toEqual([
      "collections/books.json",
    ]);
    expect((missing as ConfigInvalidError).files[0]?.issues[0]?.path[0]).toBe("collection");
    expect(c.registry.collections.get("books")).toBeUndefined();
  });

  it("imports an export made before a setting was renamed under its new key, with a notice", async () => {
    const b = await site({ renamed: true });
    const files: ConfigFiles = new Map([
      [
        "settings.json",
        `${JSON.stringify({ formatVersion: 1, settings: { "posts.permalink": "/blog/:slug" } }, null, 2)}\n`,
      ],
    ]);
    const result = await b.config.import(files, system);
    expect(result.notices).toContain(
      `"posts.permalink" is now "${RENAMED}": its value is imported there`,
    );
    expect(await readSetting(sessionOf(b.test.database), RENAMED)).toBe("/blog/:slug");
    expect(await readSetting(sessionOf(b.test.database), "posts.permalink")).toBeUndefined();
  });

  it("is idempotent and reports nothing to do the second time", async () => {
    const { files } = await source();
    const b = await site();
    await b.config.import(files, system);
    const second = await b.config.import(files, system);
    expect(second.status).toBe("unchanged");
    expect(second.snapshot).toBeNull();
    expect(second.items.every((i) => i.action === "unchanged")).toBe(true);
  });

  it("validates every file before changing anything", async () => {
    const { files } = await source();
    const b = await site();
    const broken = new Map(files);
    broken.set("collections/zz.json", "{ not json");
    broken.set("collections/wrong.json", JSON.stringify({ formatVersion: 1, collection: books }));
    broken.set("singletons/shop.json", JSON.stringify({ formatVersion: 2, singleton: shop }));
    broken.set("notes.txt", "hello");
    broken.set(
      "settings.json",
      JSON.stringify({
        formatVersion: 1,
        settings: { siteTitle: "", "smtp.password": "hunter2", unknown: 1 },
      }),
    );
    const error = await b.config.import(broken, system).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigInvalidError);
    const { files: problems } = error as ConfigInvalidError;
    // Grouped by file, with paths inside the file.
    expect(problems.map((p) => p.file)).toEqual([
      "collections/wrong.json",
      "collections/zz.json",
      "notes.txt",
      "settings.json",
      "singletons/shop.json",
    ]);
    const paths = problems.flatMap((p) => p.issues.map((i) => [p.file, ...i.path].join(" ")));
    expect(paths).toEqual(
      expect.arrayContaining([
        "collections/zz.json",
        "notes.txt",
        "singletons/shop.json formatVersion",
        "settings.json siteTitle",
        "settings.json smtp.password",
        "settings.json unknown",
      ]),
    );
    expect(b.registry.taxonomies.get("genres")).toBeUndefined();
    expect(await readSetting(sessionOf(b.test.database), "siteTitle")).toBeUndefined();
  });

  it("refuses definitions that are also in code, and ignores locked settings", async () => {
    const b = await site({ locked: { siteTitle: "Locked" } });
    await expect(
      b.config.import(
        new Map([
          ["collections/events.json", JSON.stringify({ formatVersion: 1, collection: fromCode })],
        ]),
        system,
      ),
    ).rejects.toThrow(/defined in code \(cms.config.ts\) and in the config files/);
    const result = await b.config.import(
      new Map([
        ["settings.json", JSON.stringify({ formatVersion: 1, settings: { siteTitle: "X" } })],
      ]),
      system,
    );
    expect(result.notices).toEqual([
      expect.stringContaining('"siteTitle" is set in cms.config.ts'),
    ]);
    expect(await readSetting(sessionOf(b.test.database), "siteTitle")).toBeUndefined();
  });

  it("needs confirmation for destructive changes, and only plans on a dry run", async () => {
    const { site: a, files } = await source();
    const entries = createEntriesService({ database: a.test.database, registry: a.registry });
    await entries.create("authors", { values: { name: "Ursula" } }, system);
    const withoutName = {
      ...authors,
      fields: authors.fields.filter((f) => f.name !== "name"),
    };
    const changed = new Map(files);
    changed.set(
      "collections/authors.json",
      JSON.stringify({ formatVersion: 1, collection: withoutName }),
    );

    const planned = await a.config.import(changed, { ...system, dryRun: true });
    expect(planned.status).toBe("planned");
    const blocked = await a.config.import(changed, system);
    expect(blocked.status).toBe("needsConfirmation");
    expect(blocked.items.find((i) => i.slug === "authors")).toMatchObject({
      action: "update",
      destructive: true,
    });
    expect(a.registry.collections.get("authors")?.collection.fields).toHaveLength(2);

    const applied = await a.config.import(changed, { ...system, confirm: true });
    expect(applied.status).toBe("applied");
    expect(a.registry.collections.get("authors")?.collection.fields).toHaveLength(1);
  });

  it("keeps definitions without a file unless pruning", async () => {
    const { site: a, files } = await source();
    const withoutShop = new Map([...files].filter(([path]) => path !== "singletons/shop.json"));
    const kept = await a.config.import(withoutShop, system);
    expect(kept.status).toBe("unchanged");
    expect(kept.items).toContainEqual(expect.objectContaining({ slug: "shop", action: "keep" }));
    expect(a.registry.singletons.get("shop")).toBeDefined();

    const pruned = await a.config.import(withoutShop, { ...system, prune: true, confirm: true });
    expect(pruned.status).toBe("applied");
    expect(pruned.items).toContainEqual(
      expect.objectContaining({ slug: "shop", action: "remove" }),
    );
    expect(a.registry.singletons.get("shop")).toBeUndefined();
  });

  it("can be run again after failing half-way", async () => {
    const { files } = await source();
    const b = await site();
    // A stray table makes creating "books" fail, after "authors" was created.
    const booksTable = describeCollection(
      JSON.parse(files.get("collections/books.json") ?? "").collection,
    ).tables[0]?.name;
    await executeTestStatement(b.test.database, `CREATE TABLE ${booksTable} (x integer)`);
    const error = await b.config.import(files, system).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportFailedError);
    expect((error as ImportFailedError).applied.map((a) => a.slug)).toEqual([
      "genres",
      "shop",
      "authors",
    ]);
    expect((error as ImportFailedError).message).toContain("Run it again");

    await executeTestStatement(b.test.database, `DROP TABLE ${booksTable}`);
    const retry = await b.config.import(files, system);
    expect(retry.status).toBe("applied");
    expect(retry.items.map((i) => `${i.action} ${i.slug}`)).toEqual([
      "unchanged genres",
      "unchanged shop",
      "unchanged authors",
      "create books",
    ]);
  });

  it("refuses imports and definition changes while another process holds the schema lock", async () => {
    const b = await site({ lockWaitMs: 0 });
    await acquireLease(b.test.database, "schema", "another-process", 60_000);
    await expect(b.registry.taxonomies.create(genres, system)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(
      b.config.import(
        new Map([
          ["taxonomies/genres.json", JSON.stringify({ formatVersion: 1, taxonomy: genres })],
        ]),
        system,
      ),
    ).rejects.toThrow(/Another process is changing the schema/);
  });

  it("runs two imports in one process one after the other", async () => {
    const { files } = await source();
    const b = await site();
    const [first, second] = await Promise.all([
      b.config.import(files, system),
      b.config.import(files, system),
    ]);
    expect(first.status).toBe("applied");
    expect(second.status).toBe("unchanged");
  });

  describe("plan hash", () => {
    it("plans with a hash, and applies exactly that plan", async () => {
      const { files } = await source();
      const b = await site();
      const plan = await b.config.import(files, { ...system, dryRun: true });
      expect(plan.status).toBe("planned");
      expect(plan.planHash).toMatch(/^[0-9a-f]{64}$/);
      expect(b.registry.collections.get("books")).toBeUndefined();
      // The same files plan the same.
      expect((await b.config.import(files, { ...system, dryRun: true })).planHash).toBe(
        plan.planHash,
      );
      const applied = await b.config.import(files, {
        ...system,
        expectedPlanHash: plan.planHash,
      });
      expect(applied.status).toBe("applied");
      expect(applied.planHash).toBe(plan.planHash);
    });

    it("refuses a stale plan and changes nothing", async () => {
      const { files } = await source();
      const b = await site();
      const plan = await b.config.import(files, { ...system, dryRun: true });
      // Someone changes the site between the review and the apply.
      await writeSetting(sessionOf(b.test.database), "siteTitle", "Another title");
      const stale = await b.config.import(files, { ...system, expectedPlanHash: plan.planHash });
      expect(stale.status).toBe("planChanged");
      expect(stale.planHash).not.toBe(plan.planHash);
      expect(stale.settings).toContainEqual(
        expect.objectContaining({ key: "siteTitle", from: "Another title", to: "Bookshop" }),
      );
      expect(b.registry.collections.get("books")).toBeUndefined();
      await expect(readSetting(sessionOf(b.test.database), "siteTitle")).resolves.toBe(
        "Another title",
      );
      // The new plan applies.
      const applied = await b.config.import(files, {
        ...system,
        expectedPlanHash: stale.planHash,
      });
      expect(applied.status).toBe("applied");
    });

    it("lets only one of two applies of the same plan through", async () => {
      const { files } = await source();
      const b = await site();
      const plan = await b.config.import(files, { ...system, dryRun: true });
      const apply = () => b.config.import(files, { ...system, expectedPlanHash: plan.planHash });
      const results = await Promise.all([apply(), apply()]);
      expect(results.map((r) => r.status).sort()).toEqual(["applied", "planChanged"]);
    });

    it("hashes whether runtime definitions without a file are pruned", async () => {
      const { files } = await source();
      const b = await site();
      await b.config.import(files, system);
      const withoutShop = new Map([...files].filter(([path]) => !path.includes("shop")));
      const kept = await b.config.import(withoutShop, { ...system, dryRun: true });
      const pruned = await b.config.import(withoutShop, { ...system, dryRun: true, prune: true });
      expect(pruned.items).toContainEqual(
        expect.objectContaining({ slug: "shop", action: "remove" }),
      );
      expect(kept.planHash).not.toBe(pruned.planHash);
    });
  });
});
