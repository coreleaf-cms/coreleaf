import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import { q } from "@coreleaf/plugin-kit";
import type { CollectionInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANONYMOUS_ACTOR, SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService, type Entry } from "./entries.ts";
import { createMenusService, type MenusService } from "./menus.ts";
import type { PluginDefinitionSet } from "./plugin-definitions.ts";
import { createPublicSite, type PublicSite } from "./public-site.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService } from "./settings.ts";
import { createSingletonsService } from "./singletons.ts";
import { createTemplateData, type PublicEntryShape, type TemplateData } from "./template-data.ts";
import { createTermsService, type TermsService } from "./terms.ts";

/**
 * What a plugin that does not run leaves on the site (ADR 0044): every public
 * reader asks the registry's `isServed`, and each has its test here.
 */
const SHOP = "@acme/shop";
const system = { actor: SYSTEM_ACTOR };
const anonymous = { actor: ANONYMOUS_ACTOR };
const title = { name: "title", label: "Title", type: "text" } as const;

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [title],
  routing: { pattern: "/blog/:slug" },
  supports: { taxonomies: ["brands"] },
};
const products: CollectionInput = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [title],
  archive: true,
  supports: { taxonomies: ["brands"] },
};
const brands: TaxonomyInput = { slug: "brands", labels: { singular: "Brand", plural: "Brands" } };
const shop: PluginDefinitionSet = { collections: [products], taxonomies: [brands], singletons: [] };

describe.each(testDialects())("content of a plugin that does not run, on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let entries: EntriesService;
  let terms: TermsService;
  let menus: MenusService;
  let data: TemplateData;
  let site: PublicSite;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [{ ...posts, supports: {} }],
      snapshotDirectory: mkdtempSync(join(tmpdir(), "cms-served-")),
    });
    // The plugin's content types, created as its activation does; then a
    // collection of the admin that relates to them.
    await registry.plugins.claim(SHOP, shop);
    await registry.plugins.apply(SHOP, shop, "expand", { confirm: false });
    await registry.plugins.apply(SHOP, shop, "contract", { confirm: false });
    registry.plugins.setRunning(SHOP, true);
    await registry.collections.create(
      {
        slug: "reviews",
        labels: { singular: "Review", plural: "Reviews" },
        fields: [title, { name: "product", label: "Product", type: "relation", to: "products" }],
      },
      system,
    );
    entries = createEntriesService({ database: test.database, registry });
    terms = createTermsService({ database: test.database, registry });
    menus = createMenusService({ database: test.database, registry });
    data = createTemplateData({
      database: test.database,
      registry,
      entries,
      singletons: createSingletonsService({ database: test.database, registry }),
      terms,
      menus,
      media: { publicOf: () => null as never },
      respond: async (entry: Entry): Promise<PublicEntryShape> => ({ ...entry }),
      locale: async () => "en",
    });
    site = createPublicSite({
      database: test.database,
      registry,
      entries,
      settings: createSettingsService({
        database: test.database,
        settings: createSettingsRegistry({ definitions: [] }),
        env: {},
      }),
    });
  });
  afterEach(async () => {
    await test.dispose();
  });

  async function seed() {
    const acme = await terms.create("brands", { name: "Acme" }, system);
    const shirt = await entries.create(
      "products",
      {
        slug: "shirt",
        status: "published",
        values: { title: "Shirt" },
        terms: { brands: [acme.id] },
      },
      system,
    );
    const review = await entries.create(
      "reviews",
      { slug: "great", status: "published", values: { title: "Great", product: shirt.id } },
      system,
    );
    return { acme, shirt, review };
  }
  const stop = () => registry.plugins.setRunning(SHOP, false);

  it("is served while its plugin runs, and not once it stops", async () => {
    expect(registry.isServed("collection", "products")).toBe(true);
    expect(registry.isServed("collection", "posts")).toBe(true);
    stop();
    expect(registry.isServed("collection", "products")).toBe(false);
    expect(registry.isServed("taxonomy", "brands")).toBe(false);
    expect(registry.isServed("collection", "posts")).toBe(true);
  });

  it("resolves none of its paths, which stay held so no redirect rule takes them", async () => {
    const { acme } = await seed();
    stop();
    expect(await site.resolve("/products/shirt")).toEqual({ kind: "not-found", held: true });
    expect(await site.resolve("/products")).toEqual({ kind: "not-found", held: true });
    expect(await site.resolve(`/brands/${acme.slug}`)).toEqual({ kind: "not-found", held: true });
  });

  it("sends no 301 from the slug history to its entries", async () => {
    const { shirt } = await seed();
    await entries.update("products", shirt.id, { slug: "tee", expectedVersion: 1 }, system);
    expect(await site.resolve("/products/shirt")).toEqual({
      kind: "redirect",
      location: "/products/tee",
    });
    stop();
    expect(await site.resolve("/products/shirt")).toEqual({ kind: "not-found" });
  });

  it("gives templates' queries nothing of it", async () => {
    const { shirt } = await seed();
    stop();
    const result = await data.run(
      {
        list: q.entries("products"),
        one: q.entry("products", { id: shirt.id }),
        brands: q.terms("brands"),
      },
      { where: "template", page: null },
    );
    expect(result.data["list"]).toEqual([]);
    expect(result.data["one"]).toBeNull();
    expect(result.data["brands"]).toEqual([]);
  });

  it("expands a relation to it as null, like a draft", async () => {
    const { review } = await seed();
    const shown = await data.run(
      { one: q.entry("reviews", { id: review.id }, { expand: ["product"] }) },
      { where: "template", page: null },
    );
    expect(
      (shown.data["one"] as { expanded: Record<string, unknown> }).expanded["product"],
    ).not.toBeNull();
    stop();
    const hidden = await data.run(
      { one: q.entry("reviews", { id: review.id }, { expand: ["product"] }) },
      { where: "template", page: null },
    );
    expect(
      (hidden.data["one"] as { expanded: Record<string, unknown> }).expanded["product"],
    ).toBeNull();
  });

  it("is not found by anonymous readers of the API, nor by its search, while editors keep it", async () => {
    await seed();
    stop();
    await expect(entries.list("products", {}, anonymous)).rejects.toThrow(/not found/);
    await expect(entries.list("products", { q: "shirt" }, anonymous)).rejects.toThrow(/not found/);
    await expect(terms.list("brands", {}, anonymous)).rejects.toThrow(/not found/);
    expect((await entries.list("products", { q: "shirt" }, system)).total).toBe(1);
  });

  it("leaves its paths out of the sitemap", async () => {
    const { acme } = await seed();
    const paths = async () => (await site.sitemap()).map((item) => item.path);
    expect(await paths()).toEqual(
      expect.arrayContaining(["/products", "/products/shirt", `/brands/${acme.slug}`]),
    );
    stop();
    const after = await paths();
    expect(after).not.toContain("/products");
    expect(after).not.toContain("/products/shirt");
    expect(after).not.toContain(`/brands/${acme.slug}`);
    expect(after).toContain("/reviews/great");
  });

  it("lists nothing of it in a listing", async () => {
    await seed();
    stop();
    expect(await site.listing({ kind: "archive", collection: "products" }, 1)).toMatchObject({
      items: [],
      total: 0,
    });
  });

  it("hides menu items that point to it, saying why", async () => {
    const { shirt, acme } = await seed();
    const menu = await menus.create({ name: "Main" }, system);
    await menus.update(
      menu.id,
      {
        name: "Main",
        expectedVersion: 1,
        items: [
          { key: "a", target: { kind: "entry", entryId: shirt.id } },
          { key: "b", target: { kind: "term", termId: acme.id } },
          { key: "c", target: { kind: "archive", collection: "products" } },
        ],
      },
      system,
    );
    const hidden = async () => (await menus.get(menu.id, system)).items.map((item) => item.hidden);
    expect(await hidden()).toEqual([null, null, null]);
    stop();
    expect(await hidden()).toEqual(["pluginInactive", "pluginInactive", "pluginInactive"]);
  });
});
