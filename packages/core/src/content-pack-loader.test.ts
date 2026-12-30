import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { insertUser, listLoadSteps, sessionOf, uuidv7, writeSetting } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import {
  BlockSchema,
  blockNodeDefinition,
  CollectionSchema,
  type ContentPackInput,
  createBaseContentRegistry,
  SingletonSchema,
  TaxonomySchema,
} from "@coreleaf/schema";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Actor, SYSTEM_ACTOR, userActor } from "./access.ts";
import type { PackDefinitions } from "./content-pack.ts";
import {
  type ContentPackLoader,
  type ContentPackLoaderOptions,
  createContentPackLoader,
} from "./content-pack-loader.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ConflictError, ValidationError } from "./errors.ts";
import { DEFAULT_LOCALE_SETTING } from "./locales.ts";
import { createMediaService, type MediaService } from "./media.ts";
import { mediaSettingEffect } from "./media-settings.ts";
import { createMenusService, type MenusService } from "./menus.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService, type SettingsService } from "./settings.ts";
import { createSingletonsService, type SingletonsService } from "./singletons.ts";
import { createLocalStorage, type StorageDriver } from "./storage.ts";
import { createTermsService, type TermsService } from "./terms.ts";

const system = { actor: SYSTEM_ACTOR };
const NOW = new Date("2026-12-28T12:00:00Z");
const LATER = new Date(NOW.getTime() + 60 * 60_000);

const hero = BlockSchema.parse({
  label: { label: "Hero" },
  attrs: [
    { name: "title", label: "Title", type: "text" },
    { name: "button", label: "Button", type: "url" },
  ],
});
const posts = CollectionSchema.parse({
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  archive: true,
  supports: { taxonomies: ["categories"] },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "cover", label: "Cover", type: "media" },
    { name: "related", label: "Related", type: "relation", to: "posts", multiple: true },
    { name: "body", label: "Body", type: "richText" },
  ],
});
const pages = CollectionSchema.parse({
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  frontPage: true,
  supports: { hierarchical: true },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "body", label: "Body", type: "richText" },
  ],
});
const pairs = CollectionSchema.parse({
  slug: "pairs",
  labels: { singular: "Pair", plural: "Pairs" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "other", label: "Other", type: "relation", to: "pairs", required: true },
  ],
});
const categories = TaxonomySchema.parse({
  slug: "categories",
  labels: { singular: "Category", plural: "Categories" },
  hierarchical: true,
});
const footer = SingletonSchema.parse({
  slug: "footer",
  label: "Footer",
  fields: [
    { name: "note", label: "Note", type: "text" },
    { name: "badge", label: "Badge", type: "media" },
  ],
});

const doc = (...content: unknown[]) => ({ type: "doc", version: 1, content });

/** A sample pack: every kind of element, nested pages and terms, a circular required relation. */
const pack = (overrides: Partial<ContentPackInput> = {}): ContentPackInput => ({
  version: 1,
  locale: "en",
  media: [
    { file: "media/a.png", alt: "Red" },
    { file: "media/b.png", alt: "Blue" },
  ],
  terms: [
    { taxonomy: "categories", slug: "root", name: "Root", description: "Where it starts." },
    { taxonomy: "categories", slug: "child", name: "Child", parent: "root" },
  ],
  entries: [
    {
      collection: "pages",
      slug: "home",
      status: "published",
      fields: {
        title: "Home",
        body: doc({ type: "acme/hero", attrs: { title: "Hi", button: "entry:pages/about" } }),
      },
    },
    { collection: "pages", slug: "about", status: "published", fields: { title: "About" } },
    {
      collection: "pages",
      slug: "team",
      status: "published",
      parent: "about",
      fields: { title: "Team" },
    },
    {
      collection: "posts",
      slug: "first",
      status: "published",
      publishedAt: "2026-01-05T10:00:00Z",
      terms: { categories: ["child"] },
      fields: {
        title: "First",
        cover: { file: "media/a.png" },
        related: [{ collection: "posts", slug: "second" }],
        body: doc({
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "About us",
              marks: [{ type: "link", attrs: { href: "entry:pages/about" } }],
            },
          ],
        }),
      },
    },
    { collection: "posts", slug: "second", status: "draft", fields: { title: "Second" } },
    {
      collection: "pairs",
      slug: "left",
      status: "published",
      fields: { title: "Left", other: { collection: "pairs", slug: "right" } },
    },
    {
      collection: "pairs",
      slug: "right",
      status: "published",
      fields: { title: "Right", other: { collection: "pairs", slug: "left" } },
    },
  ],
  menus: [
    {
      location: "header",
      name: "Main",
      items: [
        { label: "About", entry: { collection: "pages", slug: "about" } },
        {
          label: "Posts",
          archive: "posts",
          children: [
            { term: { taxonomy: "categories", slug: "root" } },
            { label: "Elsewhere", url: "https://example.org" },
          ],
        },
      ],
    },
  ],
  singletons: [{ singleton: "footer", fields: { note: "Thanks", badge: { file: "media/b.png" } } }],
  settings: {
    "reading.frontPage": { collection: "pages", slug: "home" },
    "reading.perPage": 5,
    "site.logo": { file: "media/b.png" },
  },
  ...overrides,
});

/** A promise that never settles: the process "dies" there. */
const never = () => new Promise<never>(() => {});

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// A load writes media, entries, menus, singletons and settings, and undoing it
// reads them back: seconds against Postgres on a loaded CI runner, past the
// default 5 s.
describe.each(testDialects())("the content pack's loader on %s", { timeout: 30_000 }, (dialect) => {
  let test: TestDatabase;
  let root: string;
  let tempDir: string;
  let storage: StorageDriver;
  let entries: EntriesService;
  let terms: TermsService;
  let media: MediaService;
  let menus: MenusService;
  let singletons: SingletonsService;
  let settings: SettingsService;
  let definitions: PackDefinitions;
  let admin: { actor: Actor };
  let images: Record<string, Uint8Array>;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    root = mkdtempSync(join(tmpdir(), "cms-pack-"));
    tempDir = join(mkdtempSync(join(tmpdir(), "cms-pack-tmp-")), "tmp");
    storage = createLocalStorage({ root });
    const content = createBaseContentRegistry();
    content.registerNode(blockNodeDefinition("acme", "hero", hero));
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [posts, pages, pairs],
      taxonomies: [categories],
      singletons: [footer],
      snapshotDirectory: mkdtempSync(join(tmpdir(), "cms-pack-snap-")),
    });
    entries = createEntriesService({ database: test.database, registry, content });
    terms = createTermsService({ database: test.database, registry });
    media = createMediaService({ database: test.database, tempDir, storage, registry });
    menus = createMenusService({ database: test.database, registry });
    singletons = createSingletonsService({ database: test.database, registry, content });
    const settingsRegistry = createSettingsRegistry();
    settings = createSettingsService({
      database: test.database,
      settings: settingsRegistry,
      env: {},
      effectOf: (key) => mediaSettingEffect(test.database, settingsRegistry, key),
      canBeFrontPage: (collection) => registry.canBeFrontPage(collection),
    });
    definitions = {
      collections: [posts, pages, pairs],
      taxonomies: [categories],
      singletons: [footer],
      content,
      blocks: new Map([["acme/hero", { attrs: hero.attrs, loads: false }]]),
      theme: { name: "plain", settings: [], menuLocations: ["header"] },
      now: NOW,
    };
    const id = uuidv7();
    await insertUser(sessionOf(test.database), {
      id,
      name: "Admin",
      email: "admin@example.com",
      emailVerified: false,
      image: null,
      mustChangePassword: false,
      role: "admin",
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    admin = { actor: userActor(id, "admin") };
    const png = (background: string) =>
      sharp({ create: { width: 400, height: 200, channels: 3, background } })
        .png()
        .toBuffer();
    images = { "media/a.png": await png("red"), "media/b.png": await png("blue") };
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(root, { recursive: true, force: true });
    rmSync(dirname(tempDir), { recursive: true, force: true });
  });

  const loaderWith = (overrides: Partial<ContentPackLoaderOptions> = {}): ContentPackLoader =>
    createContentPackLoader({
      database: test.database,
      entries,
      terms,
      media,
      menus,
      singletons,
      settings,
      storage,
      definitions: () => definitions,
      readFile: async (path) => {
        const bytes = images[path];
        if (bytes === undefined) throw new Error(`No file "${path}"`);
        return bytes;
      },
      now: () => NOW,
      ...overrides,
    });
  /** The same database after a restart, once the dead process's lease expired. */
  const restarted = () => loaderWith({ owner: "after-restart", now: () => LATER });

  const files = () =>
    readdirSync(root, { recursive: true }).filter((name) => /\./.test(String(name)));
  const nothingLeft = async () => {
    expect((await entries.counts(system)).reduce((n, c) => n + c.count, 0)).toBe(0);
    expect((await entries.list("posts", { trashed: "only" }, system)).total).toBe(0);
    expect((await terms.list("categories", {}, system)).total).toBe(0);
    expect((await media.list({}, system)).total).toBe(0);
    expect(await menus.list(system)).toEqual([]);
    expect(files()).toEqual([]);
    expect(await listLoadSteps(sessionOf(test.database))).toEqual([]);
  };

  it("loads a whole pack through the services, as its author, and never twice", async () => {
    const loader = loaderWith();
    const state = await loader.load(pack(), admin);
    expect(state).toMatchObject({ status: "loaded", locale: "en", error: null });
    expect(await listLoadSteps(sessionOf(test.database))).toEqual([]);

    const first = (await entries.list("posts", { slug: "first" }, system)).items[0];
    const second = (await entries.list("posts", { slug: "second" }, system)).items[0];
    const about = (await entries.list("pages", { slug: "about" }, system)).items[0];
    const home = (await entries.list("pages", { slug: "home" }, system)).items[0];
    const team = (await entries.list("pages", { slug: "team" }, system)).items[0];
    expect(first).toMatchObject({
      status: "published",
      publishedAt: "2026-01-05T10:00:00.000Z",
      author: admin.actor.type === "user" ? admin.actor.id : null,
    });
    expect(second?.status).toBe("draft");
    expect(team?.parent).toBe(about?.id);
    const [cover] = (await media.list({}, system)).items.filter((m) => m.filename === "a.png");
    expect(first?.values["cover"]).toBe(cover?.id);
    expect(first?.values["related"]).toEqual([second?.id]);
    const aboutPath = about === undefined ? null : (await entries.routeOf(about))?.path;
    expect(JSON.stringify(first?.values["body"])).toContain(`"href":"${aboutPath}"`);
    // A block's link to an entry of the pack.
    expect(JSON.stringify(home?.values["body"])).toContain(`"button":"${aboutPath}"`);
    // Two published entries with a required relation to each other.
    const left = (await entries.list("pairs", { slug: "left" }, system)).items[0];
    const right = (await entries.list("pairs", { slug: "right" }, system)).items[0];
    expect([left?.status, right?.status]).toEqual(["published", "published"]);
    expect(left?.values["other"]).toBe(right?.id);

    // A nested menu with the four targets, in its location.
    const [summary] = await menus.list(system);
    const menu = summary === undefined ? null : await menus.get(summary.id, system);
    const child = (await terms.list("categories", {}, system)).items.find(
      (t) => t.slug === "child",
    );
    const rootTerm = (await terms.list("categories", {}, system)).items.find(
      (t) => t.slug === "root",
    );
    expect(child?.parent).toBe(rootTerm?.id);
    expect(rootTerm?.description).toBe("Where it starts.");
    expect(child?.description).toBeNull();
    expect(
      menu?.items.map((item) => ({
        label: item.label,
        target: item.target,
        nested: item.parent !== null,
      })),
    ).toEqual([
      { label: "About", target: { kind: "entry", entryId: about?.id }, nested: false },
      { label: "Posts", target: { kind: "archive", collection: "posts" }, nested: false },
      { label: "", target: { kind: "term", termId: rootTerm?.id }, nested: true },
      { label: "Elsewhere", target: { kind: "url", url: "https://example.org" }, nested: true },
    ]);
    expect(await menus.locations(system)).toEqual([{ location: "header", menuId: summary?.id }]);
    expect((await singletons.get("footer", system)).values["note"]).toBe("Thanks");
    expect(await settings.value("reading.frontPage")).toEqual(home?.id);
    expect(await settings.value("reading.perPage")).toBe(5);

    expect(await loader.status()).toMatchObject({ state: { status: "loaded" }, empty: false });
    await expect(loader.load(pack(), admin)).rejects.toThrow("already loaded");
  });

  it("refuses a pack that does not fit the site, writing nothing but why", async () => {
    const loader = loaderWith();
    const error = await loader
      .load(pack({ entries: [{ collection: "events", slug: "e", status: "draft" }] }), admin)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(await loader.status()).toMatchObject({
      state: {
        status: "failed",
        error: "The content pack does not fit the site",
        problems: expect.arrayContaining([
          expect.objectContaining({ path: ["settings", "reading.frontPage"] }),
        ]),
      },
      empty: true,
    });
    await nothingLeft();
  });

  it("runs one load at a time", async () => {
    const loader = loaderWith();
    const other = loaderWith({ owner: "another-process" });
    const results = await Promise.allSettled([
      loader.start(pack(), admin),
      other.start(pack(), admin),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((r) => r.status === "rejected");
    expect(refused?.status === "rejected" && refused.reason).toBeInstanceOf(ConflictError);
    const started = results.find((r) => r.status === "fulfilled");
    if (started?.status === "fulfilled") await started.value.finished;
    // A second start of the same loader while it runs is refused too.
    const again = loaderWith({ owner: "third" });
    await expect(again.start(pack(), admin)).rejects.toThrow("already loaded");
  });

  it("counts an entry in the trash: the site is not empty", async () => {
    const entry = await entries.create("posts", { values: { title: "Mine" } }, admin);
    await entries.trash("posts", entry.id, admin);
    const loader = loaderWith();
    expect((await loader.status()).empty).toBe(false);
    await expect(loader.load(pack(), admin)).rejects.toThrow("not empty");
  });

  it("puts settings and singletons back when a later step fails, and removes everything else", async () => {
    await singletons.update("footer", { values: { note: "Before" } }, system);
    await settings.update({ "reading.perPage": 7 }, system);
    const frontPage = await settings.value("reading.frontPage");
    const loader = loaderWith({
      menus: {
        ...menus,
        setLocations: async () => {
          throw new Error("The locations could not be saved");
        },
      },
    });
    const state = await loader.load(pack(), admin);
    expect(state).toMatchObject({
      status: "failed",
      error: "The locations could not be saved",
      undoError: null,
    });
    expect((await singletons.get("footer", system)).values).toMatchObject({
      note: "Before",
      badge: null,
    });
    expect(await settings.value("reading.perPage")).toBe(7);
    expect(await settings.value("reading.frontPage")).toEqual(frontPage);
    expect(await settings.value("site.logo")).toBeNull();
    // Children before parents, and the circular relation, did not stop it.
    await nothingLeft();
    expect(await loader.status()).toMatchObject({ state: { status: "failed" }, empty: true });

    // A retry on the still empty site loads it.
    const retried = await loaderWith().load(pack(), admin);
    expect(retried.status).toBe("loaded");
  });

  it("leaves a value a person changed after the load wrote it", async () => {
    const reached = deferred();
    const loader = loaderWith({
      menus: {
        ...menus,
        setLocations: async () => {
          reached.resolve();
          return never();
        },
      },
    });
    void loader.start(pack(), admin);
    await reached.promise;
    await settings.update({ "reading.perPage": 9 }, system);
    await restarted().recover();
    expect(await settings.value("reading.perPage")).toBe(9);
    await nothingLeft();
  });

  it("removes a media item and its files when the process dies right after creating it", async () => {
    const reached = deferred();
    const loader = loaderWith({
      media: {
        ...media,
        upload: async (input, options) => {
          await media.upload(input, options);
          reached.resolve();
          return never();
        },
      },
    });
    void loader.start(pack(), admin);
    await reached.promise;
    expect((await media.list({}, system)).total).toBe(1);
    expect(files().length).toBeGreaterThan(1);

    // The lease of the dead process still holds: nothing is undone.
    await loaderWith({ owner: "too-soon" }).recover();
    expect((await media.list({}, system)).total).toBe(1);

    const after = restarted();
    await after.recover();
    await nothingLeft();
    expect((await after.status()).state).toMatchObject({
      status: "failed",
      error: "The server stopped while loading the sample content",
      undoError: null,
    });
  });

  it("removes an entry created just before the process died, before its id was noted", async () => {
    const reached = deferred();
    const loader = loaderWith({
      entries: {
        ...entries,
        create: async (collection, input, options) => {
          await entries.create(collection, input, options);
          reached.resolve();
          return never();
        },
      },
    });
    void loader.start(pack(), admin);
    await reached.promise;
    const [step] = (await listLoadSteps(sessionOf(test.database))).filter(
      (s) => s.kind === "entry",
    );
    expect(step).toMatchObject({ key: "pages/home", elementId: null });
    await restarted().recover();
    await nothingLeft();
  });

  it("finds nothing to remove when the process died between noting an entry and creating it", async () => {
    const reached = deferred();
    const loader = loaderWith({
      entries: {
        ...entries,
        create: async () => {
          reached.resolve();
          return never();
        },
      },
    });
    void loader.start(pack(), admin);
    await reached.promise;
    const after = restarted();
    await after.recover();
    await nothingLeft();
    expect((await after.status()).state).toMatchObject({ status: "failed", undoError: null });
  });

  it("undoes in the language of the load, even when the default one changed before the restart", async () => {
    const reached = deferred();
    const loader = loaderWith({
      entries: {
        ...entries,
        create: async (collection, input, options) => {
          await entries.create(collection, input, options);
          reached.resolve();
          return never();
        },
      },
    });
    void loader.start(pack(), admin);
    await reached.promise;
    await writeSetting(sessionOf(test.database), DEFAULT_LOCALE_SETTING, "es");
    await restarted().recover();
    await nothingLeft();
  });

  it("fails and keeps a person's entry that took a slug of the pack during the load", async () => {
    let theirs: string | null = null;
    const loader = loaderWith({
      entries: {
        ...entries,
        create: async (collection, input, options) => {
          if (input.slug === "second" && theirs === null) {
            theirs = (
              await entries.create("posts", { slug: "second", values: { title: "Theirs" } }, admin)
            ).id;
          }
          return entries.create(collection, input, options);
        },
      },
    });
    const state = await loader.load(pack(), admin);
    expect(state).toMatchObject({ status: "failed", undoError: null });
    expect(state.error).toContain("someone made it");
    const left = await entries.list("posts", {}, system);
    expect(left.items.map((e) => e.id)).toEqual([theirs]);
    expect((await entries.list("pages", {}, system)).total).toBe(0);
    expect(await listLoadSteps(sessionOf(test.database))).toEqual([]);

    // Retry needs the site to be empty still.
    const status = await loader.status();
    expect(status).toMatchObject({ state: { status: "failed" }, empty: false });
    await expect(loader.load(pack(), admin)).rejects.toThrow("not empty");
    expect((await entries.list("posts", {}, system)).items.map((e) => e.id)).toEqual([theirs]);
  });

  it("undoes twice without failing, and discards a failed load's notice", async () => {
    const reached = deferred();
    const loader = loaderWith({
      menus: {
        ...menus,
        setLocations: async () => {
          reached.resolve();
          return never();
        },
      },
    });
    void loader.start(pack(), admin);
    await reached.promise;
    const after = restarted();
    await after.recover();
    await after.recover();
    await nothingLeft();
    const failed = (await after.status()).state;
    expect(failed?.status).toBe("failed");
    await after.discard();
    expect((await after.status()).state).toMatchObject({ status: "discarded" });
    await expect(after.load(pack(), admin)).rejects.toThrow("already loaded");
  });
});
