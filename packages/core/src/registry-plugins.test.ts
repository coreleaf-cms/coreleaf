import {
  openTestDatabase,
  selectTestRows,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import type { CollectionInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR, userActor } from "./access.ts";
import { createEntriesService } from "./entries.ts";
import { ConflictError, MigrationError } from "./errors.ts";
import type { PluginDefinitionSet } from "./plugin-definitions.ts";
import { temporaryFolders } from "./plugin-fixtures.test-data.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";

const SHOP = "@acme/shop";
const system = { actor: SYSTEM_ACTOR };
const admin = { actor: userActor("00000000-0000-7000-8000-000000000001", "admin") };

const products = (fields: CollectionInput["fields"] = []): CollectionInput => ({
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  routing: { pattern: "/products/:slug" },
  fields: [{ name: "title", label: "Title", type: "text", required: true }, ...fields],
});
const brands: TaxonomyInput = { slug: "brands", labels: { singular: "Brand", plural: "Brands" } };
const set = (
  collections: CollectionInput[],
  taxonomies: TaxonomyInput[] = [],
): PluginDefinitionSet => ({
  collections,
  taxonomies,
  singletons: [],
});

describe.each(testDialects())("plugins' content types on %s (ADR 0044)", (dialect) => {
  const folders = temporaryFolders();
  let test: TestDatabase;
  let snapshots: string;
  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    snapshots = folders.create();
  });
  afterEach(async () => {
    await test.dispose();
    folders.dispose();
  });

  const boot = (
    installed: Record<string, PluginDefinitionSet> = {},
    collections: CollectionInput[] = [],
  ) =>
    createSchemaRegistry({
      database: test.database,
      collections,
      pluginDefinitions: new Map(Object.entries(installed)),
      snapshotDirectory: snapshots,
    });

  async function installed(declared = set([products()], [brands])): Promise<SchemaRegistry> {
    const registry = await boot();
    await registry.plugins.claim(SHOP, declared);
    await registry.plugins.apply(SHOP, declared, "expand", { confirm: false });
    await registry.plugins.apply(SHOP, declared, "contract", { confirm: false });
    return registry;
  }

  const stored = async (table: string) =>
    selectTestRows(test.database, `SELECT slug, source, owner FROM ${table} ORDER BY slug`);

  it("stores them with their plugin as owner, served only while it runs", async () => {
    const registry = await installed();
    expect(await stored("cms_collections")).toEqual([
      { slug: "products", source: "plugin", owner: SHOP },
    ]);
    expect(await stored("cms_taxonomies")).toEqual([
      { slug: "brands", source: "plugin", owner: SHOP },
    ]);
    expect(registry.collections.get("products")).toMatchObject({ source: "plugin", owner: SHOP });
    expect(registry.isServed("collection", "products")).toBe(false);
    const entries = createEntriesService({ database: test.database, registry });
    await entries.create("products", { values: { title: "Shirt" }, status: "published" }, system);
    registry.plugins.setRunning(SHOP, true);
    expect(registry.isServed("collection", "products")).toBe(true);
    expect(registry.isServed("taxonomy", "brands")).toBe(true);
    registry.plugins.setRunning(SHOP, false);
    expect(registry.isServed("collection", "products")).toBe(false);
    // Its routes stay, so nothing else takes them.
    expect(await selectTestRows(test.database, "SELECT path FROM cms_routes")).toEqual([
      { path: "/products/shirt" },
    ]);
  });

  it("refuses a slug held elsewhere, both ways", async () => {
    const registry = await boot({}, [{ ...products(), slug: "pages" }]);
    await expect(
      registry.plugins.claim(SHOP, set([{ ...products(), slug: "pages" }])),
    ).rejects.toThrow(/already exists, in cms.config.ts/);
    await registry.plugins.claim(SHOP, set([products()]));
    await expect(registry.plugins.claim("@other/shop", set([products()]))).rejects.toThrow(
      /belongs to the plugin "@acme\/shop"/,
    );
    // The admin cannot take it, even before the plugin is activated.
    await expect(registry.collections.create(products(), admin)).rejects.toThrow(
      /belongs to the plugin "@acme\/shop"/,
    );
    await expect(
      registry.importDefinitions(
        { collections: [products()], singletons: [], taxonomies: [] },
        admin,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("refuses to boot when cms.config.ts takes a plugin's slug, naming both", async () => {
    await installed();
    await expect(boot({ [SHOP]: set([products()]) }, [products()])).rejects.toThrow(
      /The collection "products" of cms.config.ts belongs to the plugin "@acme\/shop".*give it another slug/,
    );
  });

  it("is changed only by its plugin, never from the admin", async () => {
    const registry = await installed();
    await expect(registry.collections.update("products", products(), admin)).rejects.toThrow(
      /belongs to the plugin "@acme\/shop": it changes with the plugin/,
    );
  });

  it("adds in expand and removes only in contract", async () => {
    const registry = await installed();
    const next = set([products([{ name: "price", label: "Price", type: "number" }])]);
    const whole = await registry.plugins.plan(SHOP, next, "contract");
    expect(whole.map((item) => [item.kind, item.slug, item.action, item.destructive])).toEqual([
      ["collection", "products", "update", false],
      ["taxonomy", "brands", "remove", false],
    ]);
    await registry.plugins.apply(SHOP, next, "expand", { confirm: false });
    // The taxonomy is still there until contract.
    expect(registry.taxonomies.get("brands")).toBeDefined();
    expect(registry.collections.get("products")?.collection.fields.map((f) => f.name)).toEqual([
      "title",
      "price",
    ]);
    await registry.plugins.apply(SHOP, next, "contract", { confirm: false });
    expect(registry.taxonomies.get("brands")).toBeUndefined();
  });

  it("removes a field only in contract, and needs confirmation when it has values", async () => {
    const withPrice = set([products([{ name: "price", label: "Price", type: "number" }])]);
    const registry = await installed(withPrice);
    const entries = createEntriesService({ database: test.database, registry });
    await entries.create("products", { values: { title: "Shirt", price: 10 } }, system);
    const without = set([products()]);
    await registry.plugins.apply(SHOP, without, "expand", { confirm: false });
    expect(registry.collections.get("products")?.collection.fields.map((f) => f.name)).toEqual([
      "title",
      "price",
    ]);
    const [item] = await registry.plugins.plan(SHOP, without, "contract");
    expect(item).toMatchObject({ action: "update", destructive: true });
    await expect(
      registry.plugins.apply(SHOP, without, "contract", { confirm: false }),
    ).rejects.toBeInstanceOf(MigrationError);
    await registry.plugins.apply(SHOP, without, "contract", { confirm: true });
    expect(registry.collections.get("products")?.collection.fields.map((f) => f.name)).toEqual([
      "title",
    ]);
  });

  it("refuses a field that changes its type, saying how to do it", async () => {
    const registry = await installed(
      set([products([{ name: "code", label: "Code", type: "text" }])]),
    );
    const changed = set([products([{ name: "code", label: "Code", type: "richText" }])]);
    const [item] = await registry.plugins.plan(SHOP, changed, "contract");
    expect(item?.problems.join(" ")).toMatch(
      /"code" changes its type: a plugin adds a new field in one version and removes the old one in the next/,
    );
    await expect(
      registry.plugins.apply(SHOP, changed, "contract", { confirm: true }),
    ).rejects.toThrow(/changes its type/);
  });

  it("keeps an uninstalled plugin's definitions detached with their owner, and gives them back to it", async () => {
    const registry = await installed();
    const entries = createEntriesService({ database: test.database, registry });
    await entries.create("products", { values: { title: "Shirt" }, status: "published" }, system);
    await registry.plugins.detach(SHOP);
    expect(registry.collections.get("products")).toBeUndefined();
    expect(registry.detached()).toEqual(
      expect.arrayContaining([{ kind: "collection", slug: "products", owner: SHOP }]),
    );
    expect(registry.plugins.owned(SHOP)).toEqual(
      expect.arrayContaining([{ kind: "collection", slug: "products", detached: true }]),
    );
    // After a restart without it, still detached; another package cannot take it.
    const restarted = await boot();
    expect(restarted.detached()).toEqual(
      expect.arrayContaining([{ kind: "collection", slug: "products", owner: SHOP }]),
    );
    await expect(restarted.plugins.claim("@other/shop", set([products()]))).rejects.toThrow(
      /belongs to the plugin "@acme\/shop"/,
    );
    await expect(restarted.collections.create(products(), admin)).rejects.toBeInstanceOf(
      ConflictError,
    );
    // Installed again: its definition and its content come back, with their routes.
    await restarted.plugins.claim(SHOP, set([products()], [brands]));
    expect(restarted.collections.get("products")).toMatchObject({ source: "plugin", owner: SHOP });
    expect(await selectTestRows(test.database, "SELECT path FROM cms_routes")).toEqual([
      { path: "/products/shirt" },
    ]);
    const back = createEntriesService({ database: test.database, registry: restarted });
    expect((await back.list("products", {}, system)).items).toHaveLength(1);
  });

  it("frees on uninstall the slugs it declared but never created", async () => {
    const registry = await boot();
    await registry.plugins.claim(SHOP, set([products()]));
    await registry.plugins.detach(SHOP);
    await expect(registry.plugins.claim("@other/shop", set([products()]))).resolves.toBeUndefined();
  });
});
