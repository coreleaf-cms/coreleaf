import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  openTestDatabase,
  selectTestRows,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANONYMOUS_ACTOR, createCapabilityRegistry, SYSTEM_ACTOR, userActor } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { MigrationError, ValidationError } from "./errors.ts";
import { createMediaService } from "./media.ts";
import { createPackageStore, type PackageStore, uploadedChoices } from "./package-store.ts";
import { patternSettingEffect } from "./pattern-settings.ts";
import { discoverPlugins } from "./plugin-discovery.ts";
import { temporaryFolders, writePlugin } from "./plugin-fixtures.test-data.ts";
import { pluginSettingDefinitions } from "./plugin-settings.ts";
import { createPlugins, type Plugins } from "./plugins.ts";
import { createPublicSite } from "./public-site.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService, type SettingsService } from "./settings.ts";
import { createLocalStorage } from "./storage.ts";

const admin = { actor: userActor("00000000-0000-7000-8000-000000000001", "admin") };
const NAME = "@acme/shop";

type Seen = string[];
const seen = (): Seen => {
  const store = globalThis as { __cmsContentTypesTest?: Seen };
  store.__cmsContentTypesTest ??= [];
  return store.__cmsContentTypesTest;
};

/** Records what ran and which fields its collection had then; `fail` makes `activate` throw. */
const module = (version: string, fail = false) => `
const seen = (globalThis.__cmsContentTypesTest ??= []);
export default {
  activate() {
    seen.push("activate ${version}");
    ${fail ? 'throw new Error("activate broke");' : ""}
  },
};
`;

const field = (name: string) => ({ name, label: name, type: "text" }) as const;
const products = (...extra: string[]) => ({
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [field("title"), ...extra.map(field)],
});
const shop = (collection: Record<string, unknown> = products()) => ({
  permissions: { "content:define": { slugs: ["products"] } },
  collections: [collection],
});

describe.each(testDialects())("plugins' content types on %s (ADR 0044)", (dialect) => {
  const folders = temporaryFolders();
  let test: TestDatabase;
  let site: string;
  let store: PackageStore;
  let registry: SchemaRegistry;
  let entries: EntriesService;
  let settings: SettingsService;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    site = folders.create();
    store = createPackageStore({
      dataDir: join(site, "data"),
      versions: { coreVersion: "0.3.0", preactVersion: "11.2.0" },
    });
    mkdirSync(join(site, "snapshots"));
    seen().length = 0;
  });
  afterEach(async () => {
    await test.dispose();
    folders.dispose();
  });

  /** A version as an upload keeps it: its folder and its record. */
  function keep(version: string, manifest: Record<string, unknown>, code = module(version)) {
    const root = join(store.folderOf("plugin"), NAME, version);
    writePlugin(root, NAME, { pkg: { version }, manifest: { ...manifest, version }, module: code });
    writeFileSync(
      join(store.folderOf("plugin"), NAME, `${version}.json`),
      JSON.stringify({ hash: version, uploadedAt: new Date().toISOString() }),
    );
  }

  /** The site as a boot builds it: what `cms.config.ts` defines, then the plugins. */
  async function boot(
    options: {
      installed?: string;
      code?: { slug: string }[];
      postsIndex?: boolean;
      required?: string[];
      disabled?: string[];
    } = {},
  ): Promise<Plugins> {
    const discovered = discoverPlugins({
      bundled: [],
      packages: [],
      siteDir: site,
      coreVersion: "0.3.0",
      uploaded: uploadedChoices(store, "plugin", () => options.installed ?? "1.0.0"),
    });
    const installed = new Map(
      (await selectTestRows(test.database, "SELECT name, status FROM cms_plugins"))
        .filter((row) => row["status"] !== "uninstalled")
        .flatMap((row) => {
          const found = discovered.find((plugin) => plugin.name === row["name"])?.manifest;
          return found == null
            ? []
            : [
                [
                  String(row["name"]),
                  {
                    collections: found.collections,
                    taxonomies: found.taxonomies,
                    singletons: found.singletons,
                  },
                ] as const,
              ];
        }),
    );
    registry = await createSchemaRegistry({
      database: test.database,
      pluginDefinitions: installed,
      snapshotDirectory: join(site, "snapshots"),
      collections: [
        {
          slug: "posts",
          labels: { singular: "Post", plural: "Posts" },
          fields: [field("title")],
          ...(options.postsIndex === true && { index: true }),
        },
        ...(options.code ?? []).map((one) => ({
          slug: one.slug,
          labels: { singular: "Thing", plural: "Things" },
          fields: [field("title")],
        })),
      ],
    });
    entries = createEntriesService({ database: test.database, registry });
    settings = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry({ definitions: pluginSettingDefinitions(discovered) }),
      env: {},
      effectOf: (key) => patternSettingEffect(() => registry, key),
    });
    return createPlugins({
      database: test.database,
      discovered,
      settings,
      capabilities: createCapabilityRegistry(),
      entries,
      media: createMediaService({
        database: test.database,
        storage: createLocalStorage({ root: join(site, "uploads") }),
        tempDir: join(site, "tmp"),
        registry,
        images: null,
      }),
      respond: {
        entry: async (entry) => ({ ...entry, author: null, route: null }),
        media: async (item) => ({ ...item, url: "", variants: [], createdBy: null }),
      },
      definitions: registry.plugins,
      snapshotDirectory: join(site, "snapshots"),
      uploads: { store, allowed: true, coreVersion: "0.3.0" },
      required: new Set(options.required ?? []),
      disabled: new Set(options.disabled ?? []),
      log: () => {},
    });
  }

  async function running(manifest = shop()): Promise<Plugins> {
    keep("1.0.0", manifest);
    const plugins = await boot();
    await plugins.install(NAME, admin);
    await plugins.approve(NAME, admin);
    await plugins.activate(NAME, admin);
    return plugins;
  }

  const product = (values: Record<string, unknown>, slug = "shirt") =>
    entries.create("products", { slug, status: "published", values }, { actor: SYSTEM_ACTOR });
  const site_ = () =>
    createPublicSite({
      database: test.database,
      registry,
      entries,
      settings: createSettingsService({
        database: test.database,
        settings: createSettingsRegistry({ definitions: [] }),
        env: {},
      }),
    });

  it("creates its collection at activation, owned by it, and serves it while it runs", async () => {
    keep("1.0.0", shop());
    const plugins = await boot();
    await plugins.install(NAME, admin);
    // Claimed at install, created only at activation.
    expect(registry.collections.get("products")).toBeUndefined();
    await plugins.approve(NAME, admin);
    await plugins.activate(NAME, admin);
    expect(registry.collections.get("products")).toMatchObject({ source: "plugin", owner: NAME });
    expect(registry.isServed("collection", "products")).toBe(true);
    await product({ title: "Shirt" });
    expect(await site_().resolve("/products/shirt")).toMatchObject({ kind: "entry" });
  });

  it("refuses to activate a second index, naming the collection that is (ADR 0046)", async () => {
    keep("1.0.0", shop({ ...products(), index: true }));
    const plugins = await boot({ postsIndex: true });
    await plugins.install(NAME, admin);
    await plugins.approve(NAME, admin);
    await expect(plugins.activate(NAME, admin)).rejects.toThrow(
      /Only one collection can be the site's index: "posts" already is, so "products" of @acme\/shop cannot be/,
    );
    expect(registry.isServed("collection", "products")).toBe(false);
    expect(registry.indexCollection()).toBe("posts");
  });

  describe("a plugin the site needs, or one cms.config.ts turns off (ADR 0045)", () => {
    it("is never deactivated nor uninstalled, and stops the boot when it cannot start", async () => {
      await running(shop(products("color")));
      await product({ title: "Shirt", color: "blue" });
      const plugins = await boot({ required: [NAME] });
      await plugins.boot();
      await expect(plugins.deactivate(NAME, admin)).rejects.toThrow(
        `The plugin "${NAME}" cannot be deactivated: the site needs it`,
      );
      await expect(plugins.uninstall(NAME, admin)).rejects.toThrow(/cannot be uninstalled/);
      expect((await plugins.list(admin)).find((p) => p.name === NAME)?.locked).toBe("required");
      await plugins.stop();

      // A version that removes a field, deployed: it waits for a confirmation the boot cannot give.
      keep("1.1.0", shop(products()));
      const next = await boot({ installed: "1.1.0", required: [NAME] });
      await expect(next.boot()).rejects.toThrow(
        new RegExp(
          `The bundled plugin "${NAME}" could not start: its content types or tables need a confirmed change.*The site needs it`,
        ),
      );
    });

    it("stays off, and cannot be activated from the admin", async () => {
      await running();
      const plugins = await boot({ disabled: [NAME] });
      await plugins.boot();
      const [state] = (await plugins.list(admin)).filter((p) => p.name === NAME);
      expect(state).toMatchObject({ status: "inactive", running: false, locked: "config" });
      expect(registry.isServed("collection", "products")).toBe(false);
      await expect(plugins.activate(NAME, admin)).rejects.toThrow(
        `The plugin "${NAME}" is turned off in cms.config.ts: turn it on there`,
      );
    });
  });

  describe("a URL pattern that follows its setting (ADR 0047)", () => {
    const KEY = `plugin.${NAME}.permalink`;
    const store = () => ({
      permissions: { "content:define": { slugs: ["products"] }, settings: true },
      settings: [{ name: "permalink", label: "Permalink", type: "text", default: "/tienda/:slug" }],
      collections: [{ ...products(), routing: { pattern: { setting: "permalink" } } }],
    });

    it("starts at the setting's default, and moves its URLs when the setting changes, after confirmation", async () => {
      await running(store());
      expect(registry.patternSettingOf(KEY)).toBe("products");
      await product({ title: "Shirt" });
      expect(await site_().resolve("/tienda/shirt")).toMatchObject({ kind: "entry" });

      const error = await settings
        .update({ [KEY]: "/store/:slug" }, admin)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MigrationError);
      expect((error as MigrationError).result).toMatchObject({
        status: "needsConfirmation",
        routes: { changed: 1 },
      });
      expect(await site_().resolve("/tienda/shirt")).toMatchObject({ kind: "entry" });

      await settings.update({ [KEY]: "/store/:slug" }, { ...admin, confirm: true });
      expect(await site_().resolve("/store/shirt")).toMatchObject({ kind: "entry" });
      expect(await site_().resolve("/tienda/shirt")).toEqual({
        kind: "redirect",
        location: "/store/shirt",
      });
      expect(registry.collections.get("products")).toMatchObject({
        source: "plugin",
        owner: NAME,
        collection: { routing: { pattern: "/store/:slug", setting: "permalink" } },
      });
    });

    it("refuses a value that is not a URL pattern, on the setting", async () => {
      await running(store());
      const error = await settings.update({ [KEY]: "/store" }, admin).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues).toMatchObject([
        { path: [KEY], message: expect.stringMatching(/:slug, :id or :path/) },
      ]);
    });

    it("creates the collection with the value set before its first activation, and keeps it on an update", async () => {
      keep("1.0.0", store());
      const plugins = await boot();
      await plugins.install(NAME, admin);
      await settings.update({ [KEY]: "/shop/:slug" }, admin);
      await plugins.approve(NAME, admin);
      await plugins.activate(NAME, admin);
      await product({ title: "Shirt" });
      expect(await site_().resolve("/shop/shirt")).toMatchObject({ kind: "entry" });

      // A new version declares the same binding: the URLs do not move back to the default.
      keep("1.1.0", {
        ...store(),
        collections: [{ ...products("price"), routing: { pattern: { setting: "permalink" } } }],
      });
      await plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
      expect(await site_().resolve("/shop/shirt")).toMatchObject({ kind: "entry" });
    });
  });

  it("refuses the install when cms.config.ts holds one of its slugs", async () => {
    keep("1.0.0", shop());
    const plugins = await boot({ code: [{ slug: "products" }] });
    await expect(plugins.install(NAME, admin)).rejects.toThrow(/products/);
  });

  it("refuses a boot whose cms.config.ts takes a slug the plugin holds", async () => {
    await running();
    await expect(boot({ code: [{ slug: "products" }] })).rejects.toThrow(
      /"products" of cms\.config\.ts belongs to the plugin "@acme\/shop"/,
    );
  });

  it("is not served while deactivated: its routes stay reserved, and come back on reactivation", async () => {
    const plugins = await running();
    await product({ title: "Shirt" });
    await plugins.deactivate(NAME, admin);
    expect(registry.isServed("collection", "products")).toBe(false);
    expect(await site_().resolve("/products/shirt")).toEqual({ kind: "not-found", held: true });
    const routes = await selectTestRows(test.database, "SELECT path FROM cms_routes");
    expect(routes.map((row) => row["path"])).toContain("/products/shirt");
    // Not to anonymous readers; editors keep editing it.
    await expect(entries.list("products", {}, { actor: ANONYMOUS_ACTOR })).rejects.toThrow(
      /not found/,
    );
    expect((await entries.list("products", {}, admin)).total).toBe(1);
    await plugins.activate(NAME, admin);
    expect(await site_().resolve("/products/shirt")).toMatchObject({ kind: "entry" });
  });

  it("keeps its content detached on uninstall, and gives it back when the same package is installed again", async () => {
    const plugins = await running();
    await product({ title: "Shirt" });
    const dry = await plugins.uninstall(NAME, { ...admin, deleteData: true });
    expect(dry).toMatchObject({
      status: "needsConfirmation",
      content: [{ collection: "products", entries: 1 }],
    });
    await plugins.uninstall(NAME, admin);
    expect(registry.collections.get("products")).toBeUndefined();
    expect(registry.detached()).toContainEqual({
      kind: "collection",
      slug: "products",
      owner: NAME,
    });
    await plugins.install(NAME, admin);
    await plugins.approve(NAME, admin);
    await plugins.activate(NAME, admin);
    expect(registry.collections.get("products")).toMatchObject({ owner: NAME });
    expect((await entries.list("products", {}, ANONYMOUS_ACTOR_OPTIONS)).total).toBe(1);
  });

  it("refuses its content types without content:define", async () => {
    keep("1.0.0", { collections: [products()] });
    const plugins = await boot();
    const [state] = await plugins.list(admin);
    expect(state?.problem?.message).toMatch(/content:define/);
    await expect(plugins.install(NAME, admin)).rejects.toThrow();
  });

  it("adds a field before the new code runs and removes it on rollback, counting its values", async () => {
    const plugins = await running();
    keep("1.1.0", shop(products("color")));
    await plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
    expect(registry.collections.get("products")?.collection.fields.map((f) => f.name)).toEqual([
      "title",
      "color",
    ]);
    await product({ title: "Shirt", color: "blue" });
    await product({ title: "Hat", color: "red" }, "hat");
    const dry = await plugins.rollback(NAME, admin);
    expect(dry.status).toBe("needsConfirmation");
    const [change] = dry.status === "needsConfirmation" ? dry.definitions : [];
    expect(change).toMatchObject({ kind: "collection", slug: "products", destructive: true });
    expect(change?.migration?.steps.find((step) => step.step.op === "dropColumn")).toMatchObject({
      destructive: true,
      rows: 2,
    });
    await plugins.rollback(NAME, { ...admin, confirm: true });
    expect(registry.collections.get("products")?.collection.fields.map((f) => f.name)).toEqual([
      "title",
    ]);
    expect((await entries.list("products", {}, admin)).total).toBe(2);
    // Copied first, as any destructive step (ADR 0007).
    const copied = await selectTestRows(
      test.database,
      "SELECT id FROM cms_schema_migrations WHERE target_slug = 'products' AND snapshot IS NOT NULL",
    );
    expect(copied.length).toBe(1);
  });

  it("copies nothing on a rollback without destructive steps", async () => {
    const plugins = await running(shop(products("color")));
    keep("1.1.0", shop(products("color", "size")));
    await plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
    const copies = () =>
      selectTestRows(
        test.database,
        "SELECT id FROM cms_schema_migrations WHERE target_slug = 'products' AND snapshot IS NOT NULL",
      );
    const before = (await copies()).length;
    keep("1.0.0", shop(products("color", "size")));
    // 1.0.0 as kept declares the same fields: the plan to it removes nothing.
    await plugins.rollback(NAME, { ...admin, confirm: true });
    expect((await copies()).length).toBe(before);
  });

  it("refuses an update that changes a field's type, saying how", async () => {
    const plugins = await running(shop(products("color")));
    keep("1.1.0", {
      ...shop(),
      collections: [
        {
          ...products(),
          fields: [field("title"), { name: "color", label: "color", type: "richText" }],
        },
      ],
    });
    await expect(plugins.update(NAME, "1.1.0", admin)).rejects.toThrow(/new field/);
  });

  it("takes back what the update added when the new code fails, losing nothing from before", async () => {
    const plugins = await running(shop(products("color")));
    await product({ title: "Shirt", color: "blue" });
    keep("1.1.0", shop(products("color", "size")), module("1.1.0", true));
    await expect(plugins.update(NAME, "1.1.0", { ...admin, confirm: true })).rejects.toThrow();
    expect(registry.collections.get("products")?.collection.fields.map((f) => f.name)).toEqual([
      "title",
      "color",
    ]);
    const [shirt] = (await entries.list("products", {}, admin)).items;
    expect(shirt?.values).toMatchObject({ color: "blue" });
    expect(seen()).toEqual(["activate 1.0.0", "activate 1.1.0", "activate 1.0.0"]);
  });

  it("removes a field only after the new code runs", async () => {
    const plugins = await running(shop(products("color")));
    keep("1.1.0", shop(products()), module("1.1.0", true));
    await expect(plugins.update(NAME, "1.1.0", { ...admin, confirm: true })).rejects.toThrow();
    // The new code failed: the field it no longer declares is still there.
    expect(registry.collections.get("products")?.collection.fields.map((f) => f.name)).toEqual([
      "title",
      "color",
    ]);
  });
});

const ANONYMOUS_ACTOR_OPTIONS = { actor: ANONYMOUS_ACTOR };
