import { archiveRoute, findRoute, routeOfTerm, sessionOf, slugHistory } from "@coreleaf/db";
import {
  executeTestStatement,
  openTestDatabase,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import type { CollectionInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ConflictError, ValidationError } from "./errors.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createTermsService, type TermsService } from "./terms.ts";

const title = { name: "title", label: "Title", type: "text", required: true } as const;
const pages: CollectionInput = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [title],
  routing: { pattern: "/:path" },
  supports: { hierarchical: true },
};
const products: CollectionInput = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [title],
};
const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
const topics: TaxonomyInput = {
  slug: "topics",
  labels: { singular: "Topic", plural: "Topics" },
  hierarchical: true,
};

const system = { actor: SYSTEM_ACTOR };

describe.each(testDialects())("archive and term routes on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let entries: EntriesService;
  let terms: TermsService;
  const session = () => sessionOf(test.database);
  const archivePath = async (collection: string) =>
    (await archiveRoute(session(), collection, "en"))?.path ?? null;
  const termPath = async (id: string) => (await routeOfTerm(session(), id, "en"))?.path ?? null;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [pages],
      taxonomies: [tags],
    });
    entries = createEntriesService({ database: test.database, registry });
    terms = createTermsService({ database: test.database, registry });
  });
  afterEach(async () => {
    await test.dispose();
  });

  /** Loses rows of a kind, as a site upgraded from before they existed. */
  const deleteRoutes = (kind: string) =>
    executeTestStatement(test.database, `delete from cms_routes where kind = '${kind}'`);
  const publishPage = (title: string) =>
    entries.create("pages", { values: { title }, status: "published" }, system);

  describe("collection archives", () => {
    it("are created with the collection, and go with confirmation", async () => {
      await registry.collections.create({ ...products, archive: true }, system);
      expect(await archivePath("products")).toBe("/products");
      await expect(findRoute(session(), "en", "/products")).resolves.toMatchObject({
        kind: "archive",
        collection: "products",
      });

      const off = { ...products, archive: false };
      await expect(registry.collections.update("products", off, system)).resolves.toMatchObject({
        status: "needsConfirmation",
        routes: { archive: "removed", changed: 1 },
      });
      expect(await archivePath("products")).toBe("/products");
      await registry.collections.update("products", off, { ...system, confirm: true });
      expect(await archivePath("products")).toBeNull();
    });

    it("refuse a path a page holds, in the dry run, changing nothing", async () => {
      await publishPage("Products");
      await registry.collections.create(products, system);
      const error = await registry.collections
        .update("products", { ...products, archive: true }, { ...system, dryRun: true })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as Error).message).toMatch(/"\/products" is already the URL of entry/);
      expect(await archivePath("products")).toBeNull();
      // A new collection with an archive on a taken path is refused too.
      await publishPage("Catalog");
      await expect(
        registry.collections.create({ ...products, slug: "catalog", archive: true }, system),
      ).rejects.toThrow(ConflictError);
      expect(registry.collections.get("catalog")).toBeUndefined();
    });

    it("take their path from entries: a generated slug moves away, a typed one is refused", async () => {
      await registry.collections.create({ ...products, archive: true }, system);
      const generated = await publishPage("Products");
      expect(generated.slug).toBe("products-2");
      await expect(
        entries.create(
          "pages",
          { values: { title: "Shop" }, slug: "products", status: "published" },
          system,
        ),
      ).rejects.toThrow(/"\/products" already belongs to the archive of "products"/);
    });

    it("come back at boot when missing, and go with a detached collection", async () => {
      const boot = (collections: CollectionInput[]) =>
        createSchemaRegistry({ database: test.database, collections, taxonomies: [tags] });
      await boot([pages, { ...products, archive: true }]);
      const news = await terms.create("tags", { name: "News" }, system);
      await deleteRoutes("archive");
      await deleteRoutes("term");
      await boot([pages, { ...products, archive: true }]);
      expect(await archivePath("products")).toBe("/products");
      expect(await termPath(news.id)).toBe("/tags/news");
      await boot([pages]);
      expect(await archivePath("products")).toBeNull();
    });
  });

  describe("term routes", () => {
    it("are flat, follow renames with a 301, and go with the term", async () => {
      const news = await terms.create("tags", { name: "News" }, system);
      expect(await termPath(news.id)).toBe("/tags/news");

      await terms.update("tags", news.id, { slug: "updates" }, system);
      expect(await termPath(news.id)).toBe("/tags/updates");
      await expect(findRoute(session(), "en", "/tags/news")).resolves.toBeNull();
      expect(await slugHistory(session(), { type: "term", id: news.id })).toMatchObject([
        { slug: "news", locale: "en", path: "/tags/news" },
      ]);

      await terms.delete("tags", news.id, system);
      await expect(findRoute(session(), "en", "/tags/updates")).resolves.toBeNull();
    });

    it("are flat in hierarchical taxonomies", async () => {
      await registry.taxonomies.create(topics, system);
      const parent = await terms.create("topics", { name: "Travel" }, system);
      const child = await terms.create("topics", { name: "Asia", parent: parent.id }, system);
      expect(await termPath(child.id)).toBe("/topics/asia");
    });

    it("refuse a slug whose path something else holds", async () => {
      const page = await publishPage("Tags");
      await entries.create(
        "pages",
        { values: { title: "Cooking" }, parent: page.id, status: "published" },
        system,
      );
      const error = await terms.create("tags", { name: "Cooking" }, system).catch((e) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues).toEqual([
        {
          path: ["slug"],
          message: '/tags/cooking is used by the page "Cooking"',
          code: "route_taken",
        },
      ]);
    });

    it("appear and go with the taxonomy's routing", async () => {
      await registry.taxonomies.create({ ...topics, routing: false }, system);
      const travel = await terms.create("topics", { name: "Travel" }, system);
      expect(await termPath(travel.id)).toBeNull();

      await registry.taxonomies.update("topics", topics, system);
      expect(await termPath(travel.id)).toBe("/topics/travel");
      await registry.taxonomies.update("topics", { ...topics, routing: false }, system);
      expect(await termPath(travel.id)).toBeNull();
    });

    it("refuse turning routing on when a term's path is taken", async () => {
      await registry.taxonomies.create({ ...topics, routing: false }, system);
      await terms.create("topics", { name: "Travel" }, system);
      const page = await publishPage("Topics");
      await entries.create(
        "pages",
        { values: { title: "Travel" }, parent: page.id, status: "published" },
        system,
      );
      await expect(registry.taxonomies.update("topics", topics, system)).rejects.toThrow(
        /collide with existing URLs: \/topics\/travel is used by the page "Travel"/,
      );
    });
  });
});
