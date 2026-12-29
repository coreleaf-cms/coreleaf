import { sessionOf, slugHistory, uuidv7 } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput, SingletonInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ConflictError, NotFoundError, type ValidationError } from "./errors.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSingletonsService } from "./singletons.ts";
import { createTermsService, type TermsService } from "./terms.ts";

const categories: TaxonomyInput = {
  slug: "categories",
  labels: { singular: "Category", plural: "Categories" },
  hierarchical: true,
};
const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
const sizes: TaxonomyInput = { slug: "sizes", labels: { singular: "Size", plural: "Sizes" } };

const products: CollectionInput = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "size", label: "Size", type: "term", taxonomy: "sizes", required: true },
  ],
  supports: { taxonomies: ["categories", "tags"] },
};

const footer: SingletonInput = {
  slug: "footer",
  label: "Footer",
  fields: [{ name: "size", label: "Size", type: "term", taxonomy: "sizes" }],
};

const NOW = "2026-12-04T12:00:00.000Z";

describe.each(testDialects())("terms on %s", (dialect) => {
  let test: TestDatabase;
  let terms: TermsService;
  let entries: EntriesService;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    const registry = await createSchemaRegistry({
      database: test.database,
      taxonomies: [categories, tags, sizes],
      collections: [products],
      singletons: [footer],
    });
    const now = () => new Date(NOW);
    terms = createTermsService({ database: test.database, registry, now });
    entries = createEntriesService({ database: test.database, registry, now });
  });
  afterEach(async () => {
    await test.dispose();
  });

  describe("terms service", () => {
    it("creates terms with generated slugs and a hierarchy", async () => {
      const root = await terms.create("categories", { name: "Café y Té" }, { actor: SYSTEM_ACTOR });
      expect(root).toMatchObject({ slug: "cafe-y-te", parent: null, createdAt: NOW });
      const same = await terms.create("categories", { name: "Café y té" }, { actor: SYSTEM_ACTOR });
      expect(same.slug).toBe("cafe-y-te-2");
      const child = await terms.create(
        "categories",
        { name: "Espresso", parent: root.id },
        { actor: SYSTEM_ACTOR },
      );
      expect(child.parent).toBe(root.id);
      await expect(terms.get("categories", child.id, { actor: SYSTEM_ACTOR })).resolves.toEqual(
        child,
      );
      await expect(terms.get("tags", child.id, { actor: SYSTEM_ACTOR })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      const roots = await terms.list("categories", { parent: null }, { actor: SYSTEM_ACTOR });
      expect(roots.items.map((t) => t.slug).sort()).toEqual(["cafe-y-te", "cafe-y-te-2"]);
      const emoji = await terms.create("tags", { name: "🎉" }, { actor: SYSTEM_ACTOR });
      expect(emoji.slug).toBe(emoji.id);
    });

    it("refuses parents in flat taxonomies, from other taxonomies and in cycles", async () => {
      const tag = await terms.create("tags", { name: "News" }, { actor: SYSTEM_ACTOR });
      await expect(
        terms.create("tags", { name: "Sub", parent: tag.id }, { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/not hierarchical/);
      await expect(
        terms.create("categories", { name: "X", parent: tag.id }, { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/Not found/);
      const a = await terms.create("categories", { name: "A" }, { actor: SYSTEM_ACTOR });
      const b = await terms.create(
        "categories",
        { name: "B", parent: a.id },
        { actor: SYSTEM_ACTOR },
      );
      await expect(
        terms.update("categories", a.id, { parent: b.id }, { actor: SYSTEM_ACTOR }),
      ).rejects.toThrow(/own ancestor/);
    });

    it("keeps a history of slug changes", async () => {
      const term = await terms.create("tags", { name: "News" }, { actor: SYSTEM_ACTOR });
      await expect(
        terms.create("tags", { name: "Other", slug: "news" }, { actor: SYSTEM_ACTOR }),
      ).rejects.toBeInstanceOf(ConflictError);
      const renamed = await terms.update(
        "tags",
        term.id,
        { name: "Noticias", slug: "Noticias" },
        { actor: SYSTEM_ACTOR },
      );
      expect(renamed).toMatchObject({ name: "Noticias", slug: "noticias" });
      const named = await terms.update(
        "tags",
        term.id,
        { name: "Latest" },
        { actor: SYSTEM_ACTOR },
      );
      expect(named.slug).toBe("noticias");
      await expect(
        slugHistory(sessionOf(test.database), { type: "term", id: term.id }),
      ).resolves.toEqual([{ slug: "news", locale: "en", path: "/tags/news", changedAt: NOW }]);
    });

    it("deletes after a dry run, moving children to the parent", async () => {
      const root = await terms.create("categories", { name: "Root" }, { actor: SYSTEM_ACTOR });
      const middle = await terms.create(
        "categories",
        { name: "Middle", parent: root.id },
        { actor: SYSTEM_ACTOR },
      );
      const leaf = await terms.create(
        "categories",
        { name: "Leaf", parent: middle.id },
        { actor: SYSTEM_ACTOR },
      );
      const unused = await terms.delete("categories", middle.id, { actor: SYSTEM_ACTOR });
      expect(unused.status).toBe("deleted");
      await expect(
        terms.get("categories", leaf.id, { actor: SYSTEM_ACTOR }),
      ).resolves.toMatchObject({ parent: root.id });
    });

    it("reports entries and singletons that use a term before deleting it", async () => {
      const size = await terms.create("sizes", { name: "M" }, { actor: SYSTEM_ACTOR });
      const news = await terms.create("tags", { name: "News" }, { actor: SYSTEM_ACTOR });
      const product = await entries.create(
        "products",
        {
          status: "published",
          values: { title: "Shirt", size: size.id },
          terms: { tags: [news.id] },
        },
        { actor: SYSTEM_ACTOR },
      );
      await createSingletonsService({ database: test.database, registry: await reload() }).update(
        "footer",
        { values: { size: size.id } },
        { actor: SYSTEM_ACTOR },
      );

      const first = await terms.delete("sizes", size.id, { actor: SYSTEM_ACTOR });
      expect(first).toEqual({
        status: "needsConfirmation",
        usage: {
          entries: 1,
          items: [
            { kind: "collection", slug: "products", field: "size", count: 1 },
            { kind: "singleton", slug: "footer", field: "size", count: 1 },
          ],
          menus: [],
        },
      });
      expect(
        (await terms.delete("sizes", size.id, { actor: SYSTEM_ACTOR, confirm: true })).status,
      ).toBe("deleted");
      const after = await entries.get("products", product.id, { actor: SYSTEM_ACTOR });
      expect(after.values).toMatchObject({ size: null });
      expect(after).toMatchObject({ status: "published", incomplete: true });

      await expect(terms.usage("tags", news.id, { actor: SYSTEM_ACTOR })).resolves.toEqual({
        entries: 1,
        items: [{ kind: "collection", slug: "products", field: "supports.taxonomies", count: 1 }],
        menus: [],
      });
      await terms.delete("tags", news.id, { actor: SYSTEM_ACTOR, confirm: true });
      expect((await entries.get("products", product.id, { actor: SYSTEM_ACTOR })).terms).toEqual({
        categories: [],
        tags: [],
      });
    });

    async function reload() {
      return createSchemaRegistry({
        database: test.database,
        taxonomies: [categories, tags, sizes],
        collections: [products],
        singletons: [footer],
      });
    }
  });

  describe("entry terms", () => {
    it("assigns, replaces per taxonomy and keeps the order", async () => {
      const [a, b] = [
        await terms.create("categories", { name: "A" }, { actor: SYSTEM_ACTOR }),
        await terms.create("categories", { name: "B" }, { actor: SYSTEM_ACTOR }),
      ];
      const news = await terms.create("tags", { name: "News" }, { actor: SYSTEM_ACTOR });
      const entry = await entries.create(
        "products",
        {
          values: { title: "Shirt" },
          terms: { categories: [b.id, a.id], tags: [news.id] },
        },
        { actor: SYSTEM_ACTOR },
      );
      expect(entry.terms).toEqual({ categories: [b.id, a.id], tags: [news.id] });

      const changed = await entries.update(
        "products",
        entry.id,
        { terms: { categories: [a.id] } },
        { actor: SYSTEM_ACTOR },
      );
      expect(changed.terms).toEqual({ categories: [a.id], tags: [news.id] });
      const cleared = await entries.update(
        "products",
        entry.id,
        { terms: { tags: [] } },
        { actor: SYSTEM_ACTOR },
      );
      expect(cleared.terms).toEqual({ categories: [a.id], tags: [] });
      const untouched = await entries.update(
        "products",
        entry.id,
        { values: { title: "Hat" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(untouched.terms).toEqual({ categories: [a.id], tags: [] });

      const listed = await entries.list("products", { term: a.id }, { actor: SYSTEM_ACTOR });
      expect(listed.items.map((e) => e.id)).toEqual([entry.id]);
    });

    it("refuses unsupported taxonomies, foreign terms and duplicates", async () => {
      const size = await terms.create("sizes", { name: "M" }, { actor: SYSTEM_ACTOR });
      const tag = await terms.create("tags", { name: "News" }, { actor: SYSTEM_ACTOR });
      const base = { values: { title: "Shirt" } };
      await expect(
        entries.create(
          "products",
          { ...base, terms: { sizes: [size.id] } },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/does not use the taxonomy "sizes"/);
      const error = await entries
        .create(
          "products",
          { ...base, terms: { categories: [tag.id, uuidv7()] } },
          { actor: SYSTEM_ACTOR },
        )
        .catch((e: unknown) => e);
      expect((error as ValidationError).issues.map((i) => i.path)).toEqual([
        ["terms", "categories", 0],
        ["terms", "categories", 1],
      ]);
      await expect(
        entries.create(
          "products",
          { ...base, terms: { tags: [tag.id, tag.id] } },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/Duplicate terms/);
    });

    it("are part of revisions", async () => {
      const [a, b] = [
        await terms.create("tags", { name: "A" }, { actor: SYSTEM_ACTOR }),
        await terms.create("tags", { name: "B" }, { actor: SYSTEM_ACTOR }),
      ];
      const entry = await entries.create(
        "products",
        {
          values: { title: "Shirt" },
          terms: { tags: [a.id, b.id] },
        },
        { actor: SYSTEM_ACTOR },
      );
      await entries.update("products", entry.id, { terms: { tags: [] } }, { actor: SYSTEM_ACTOR });
      await terms.delete("tags", b.id, { actor: SYSTEM_ACTOR, confirm: true });
      // Both revisions share the fixed clock; pick the one with both terms.
      const first = (await entries.revisions("products", entry.id, { actor: SYSTEM_ACTOR })).find(
        (r) => (r.data as { terms: { tags?: string[] } }).terms.tags?.length === 2,
      );
      const restored = await entries.restoreRevision("products", entry.id, first?.id ?? "", {
        actor: SYSTEM_ACTOR,
      });
      expect(restored.terms).toEqual({ categories: [], tags: [a.id] });
    });
  });
});
