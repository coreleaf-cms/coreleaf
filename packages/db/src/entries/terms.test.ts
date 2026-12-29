import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigration } from "../collections/apply.ts";
import { describeCollection, describeSingleton } from "../collections/describe.ts";
import { planMigration } from "../collections/plan.ts";
import { sessionOf } from "../session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "../testing.ts";
import { uuidv7 } from "../uuid.ts";
import { deleteTaxonomyDefinition, listDefinitions, writeTaxonomyDefinition } from "./queries.ts";
import { type EntryRecord, entriesRepository } from "./repository.ts";
import { singletonRepository } from "./singletons.ts";
import {
  countTerms,
  deleteTaxonomyTerms,
  deleteTerm,
  flattenTerms,
  getTerm,
  insertTerm,
  listTerms,
  setEntryTerms,
  type TermRecord,
  termSlugsLike,
  termUsage,
  updateTerm,
} from "./terms.ts";

const products = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [
    { name: "title", label: "Title", type: "text" as const },
    { name: "size", label: "Size", type: "term" as const, taxonomy: "sizes" },
    {
      name: "variants",
      label: "Variants",
      type: "group" as const,
      multiple: true,
      fields: [{ name: "size", label: "Size", type: "term" as const, taxonomy: "sizes" }],
    },
  ],
  supports: { taxonomies: ["sizes", "tags"] },
};

const footer = {
  slug: "footer",
  label: "Footer",
  fields: [
    { name: "text", label: "Text", type: "text" as const },
    { name: "size", label: "Size", type: "term" as const, taxonomy: "sizes" },
    {
      name: "links",
      label: "Links",
      type: "select" as const,
      multiple: true,
      options: [
        { value: "a", label: "A" },
        { value: "b", label: "B" },
      ],
    },
  ],
};

const TIME = "2026-12-04T10:00:00.000Z";

describe.each(testDialects())("terms and singletons on %s", (dialect) => {
  let test: TestDatabase;
  const session = () => sessionOf(test.database);
  const productSet = describeCollection(products);
  const footerSet = describeSingleton(footer);
  const productsRepository = entriesRepository(productSet);

  function term(taxonomy: string, slug: string, overrides: Partial<TermRecord> = {}): TermRecord {
    return {
      id: uuidv7(),
      taxonomy,
      slug,
      name: slug.toUpperCase(),
      description: null,
      parent: null,
      position: null,
      createdAt: TIME,
      updatedAt: TIME,
      ...overrides,
    };
  }

  async function product(values: Record<string, unknown> = {}): Promise<string> {
    const record: EntryRecord = {
      id: uuidv7(),
      collection: "products",
      slug: uuidv7(),
      slugManual: false,
      status: "published",
      author: null,
      locale: "en",
      parent: null,
      position: null,
      template: null,
      createdAt: TIME,
      updatedAt: TIME,
      publishedAt: TIME,
      deletedAt: null,
      version: 1,
    };
    await productsRepository.insert(session(), record, values);
    return record.id;
  }

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    for (const slug of ["sizes", "tags"]) {
      await writeTaxonomyDefinition(session(), slug, { slug }, "h", "code");
    }
    for (const target of [
      { kind: "collection" as const, next: products },
      { kind: "singleton" as const, next: footer },
    ]) {
      const result = await applyMigration(test.database, planMigration(target), { source: "code" });
      expect(result.status).toBe("applied");
    }
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("stores, changes, lists and finds terms", async () => {
    const small = term("sizes", "s", { position: 2 });
    const medium = term("sizes", "m", { position: 1 });
    const large = term("sizes", "l");
    for (const t of [small, medium, large, term("tags", "s")]) await insertTerm(session(), t);
    await expect(getTerm(session(), small.id)).resolves.toEqual(small);
    await expect(getTerm(session(), "nope")).resolves.toBeNull();

    const listed = await listTerms(session(), "sizes");
    expect(listed.items.map((t) => t.slug)).toEqual(["m", "s", "l"]);
    expect(listed.total).toBe(3);

    await updateTerm(
      session(),
      large.id,
      { name: "Large", parent: medium.id },
      "2026-12-05T00:00:00.000Z",
    );
    await expect(getTerm(session(), large.id)).resolves.toMatchObject({
      name: "Large",
      parent: medium.id,
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
    const children = await listTerms(session(), "sizes", { parent: medium.id });
    expect(children.items.map((t) => t.slug)).toEqual(["l"]);
    const roots = await listTerms(session(), "sizes", { parent: null });
    expect(roots.total).toBe(2);
    await expect(termSlugsLike(session(), "sizes", "s")).resolves.toEqual(["s"]);
  });

  it("moves the children of a deleted term to its parent", async () => {
    const root = term("sizes", "root");
    const middle = term("sizes", "middle");
    const leaf = term("sizes", "leaf");
    await insertTerm(session(), root);
    await insertTerm(session(), { ...middle, parent: root.id });
    await insertTerm(session(), { ...leaf, parent: middle.id });
    await deleteTerm(session(), middle.id);
    await expect(getTerm(session(), middle.id)).resolves.toBeNull();
    await expect(getTerm(session(), leaf.id)).resolves.toMatchObject({ parent: root.id });
  });

  it("assigns terms to entries in order, per taxonomy", async () => {
    const [s, m, news] = [term("sizes", "s"), term("sizes", "m"), term("tags", "news")];
    for (const t of [s, m, news]) await insertTerm(session(), t);
    const id = await product();
    await setEntryTerms(session(), id, "sizes", [m.id, s.id]);
    await setEntryTerms(session(), id, "tags", [news.id]);
    expect((await productsRepository.get(session(), id))?.terms).toEqual({
      sizes: [m.id, s.id],
      tags: [news.id],
    });
    await setEntryTerms(session(), id, "sizes", []);
    expect((await productsRepository.get(session(), id))?.terms).toEqual({ tags: [news.id] });
    const tagged = await productsRepository.list(session(), { term: news.id });
    expect(tagged.items.map((e) => e.record.id)).toEqual([id]);
  });

  it("reports and applies what deleting a term changes", async () => {
    const m = term("sizes", "m");
    await insertTerm(session(), m);
    const assigned = await product();
    await setEntryTerms(session(), assigned, "sizes", [m.id]);
    const sized = await product({ size: m.id, variants: [{ size: m.id }, { size: m.id }] });
    const both = await product({ size: m.id });
    await setEntryTerms(session(), both, "sizes", [m.id]);
    await singletonRepository(footerSet).save(session(), "en", { size: m.id }, TIME);

    const usage = await termUsage(session(), m.id, [productSet, footerSet]);
    expect(usage.entries).toBe(3);
    expect(usage.items).toEqual([
      { kind: "collection", slug: "products", field: "supports.taxonomies", count: 2 },
      { kind: "collection", slug: "products", field: "size", count: 2 },
      { kind: "collection", slug: "products", field: "variants.size", count: 1 },
      { kind: "singleton", slug: "footer", field: "size", count: 1 },
    ]);

    await deleteTerm(session(), m.id);
    const after = await productsRepository.get(session(), sized);
    expect(after?.values).toMatchObject({ size: null, variants: [{ size: null }, { size: null }] });
    expect((await productsRepository.get(session(), assigned))?.terms).toEqual({});
    expect((await singletonRepository(footerSet).get(session(), "en"))?.values).toMatchObject({
      size: null,
    });
    await expect(termUsage(session(), m.id, [productSet])).resolves.toEqual({
      items: [],
      entries: 0,
    });
  });

  it("flattens and empties taxonomies", async () => {
    const root = term("sizes", "root");
    await insertTerm(session(), root);
    await insertTerm(session(), term("sizes", "child", { parent: root.id }));
    await expect(countTerms(session(), "sizes")).resolves.toEqual({ terms: 2, withParent: 1 });
    await flattenTerms(session(), "sizes");
    await expect(countTerms(session(), "sizes")).resolves.toEqual({ terms: 2, withParent: 0 });
    const id = await product();
    await setEntryTerms(session(), id, "sizes", [root.id]);
    await deleteTaxonomyTerms(session(), "sizes");
    await expect(countTerms(session(), "sizes")).resolves.toEqual({ terms: 0, withParent: 0 });
    expect((await productsRepository.get(session(), id))?.terms).toEqual({});
  });

  it("stores taxonomy definitions", async () => {
    await writeTaxonomyDefinition(session(), "tags", { slug: "tags", v: 2 }, "h2", "runtime");
    const rows = await listDefinitions(session(), "taxonomy");
    expect(rows.map((r) => [r.slug, r.hash, r.source])).toEqual([
      ["sizes", "h", "code"],
      ["tags", "h2", "runtime"],
    ]);
    await deleteTaxonomyDefinition(session(), "tags");
    expect((await listDefinitions(session(), "taxonomy")).map((r) => r.slug)).toEqual(["sizes"]);
  });

  it("reads and saves singletons per locale", async () => {
    const repository = singletonRepository(footerSet);
    await expect(repository.get(session(), "en")).resolves.toBeNull();
    await repository.save(session(), "en", { text: "Hi", links: ["b", "a"] }, TIME);
    await repository.save(session(), "es", { text: "Hola" }, TIME);
    await repository.save(session(), "en", { links: ["a"] }, "2026-12-05T00:00:00.000Z");
    await expect(repository.get(session(), "en")).resolves.toEqual({
      locale: "en",
      values: { text: "Hi", size: null, links: ["a"] },
      createdAt: TIME,
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
    await expect(repository.get(session(), "es")).resolves.toMatchObject({
      values: { text: "Hola", links: [] },
    });
  });
});
