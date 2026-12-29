import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeTaxonomyDefinition } from "../entries/queries.ts";
import { type EntryRecord, entriesRepository } from "../entries/repository.ts";
import { insertTerm, setEntryTerms } from "../entries/terms.ts";
import { sessionOf } from "../session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "../testing.ts";
import { uuidv7 } from "../uuid.ts";
import { applyMigration } from "./apply.ts";
import { describeCollection } from "./describe.ts";
import { countPublishedWithout, countTermAssignments } from "./notices.ts";
import { planMigration } from "./plan.ts";

const books: CollectionInput = {
  slug: "books",
  labels: { singular: "Book", plural: "Books" },
  fields: [
    { name: "title", label: "Title", type: "text" },
    { name: "pages", label: "Pages", type: "number", integer: true },
    {
      name: "genres",
      label: "Genres",
      type: "select",
      multiple: true,
      options: [{ value: "novel", label: "Novel" }],
    },
    {
      name: "seo",
      label: "SEO",
      type: "group",
      fields: [{ name: "summary", label: "Summary", type: "text" }],
    },
  ],
  supports: { taxonomies: ["tags"] },
};

const TIME = "2026-12-07T10:00:00.000Z";

describe.each(testDialects())("definition change notices on %s", (dialect) => {
  let test: TestDatabase;
  const session = () => sessionOf(test.database);
  const set = describeCollection(books);
  const repository = entriesRepository(set);

  async function book(status: string, values: Record<string, unknown>, deleted = false) {
    const record: EntryRecord = {
      id: uuidv7(),
      collection: "books",
      slug: uuidv7(),
      slugManual: false,
      status: status as EntryRecord["status"],
      author: null,
      locale: "en",
      parent: null,
      position: null,
      template: null,
      createdAt: TIME,
      updatedAt: TIME,
      publishedAt: status === "published" ? TIME : null,
      deletedAt: deleted ? TIME : null,
      version: 1,
    };
    await repository.insert(session(), record, values);
    return record.id;
  }

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    await writeTaxonomyDefinition(session(), "tags", { slug: "tags" }, "h", "code");
    const result = await applyMigration(
      test.database,
      planMigration({ kind: "collection", next: books }),
      { source: "code" },
    );
    expect(result.status).toBe("applied");
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("counts published entries, not trashed or drafts, without a value", async () => {
    await book("published", {
      title: "Dune",
      pages: 412,
      genres: ["novel"],
      seo: { summary: "x" },
    });
    await book("published", { title: "", pages: null, genres: [], seo: { summary: null } });
    await book("published", {});
    await book("draft", {});
    await book("published", {}, true);
    const count = (field: string) => countPublishedWithout(session(), set, field);
    await expect(count("title")).resolves.toBe(2);
    await expect(count("pages")).resolves.toBe(2);
    await expect(count("genres")).resolves.toBe(2);
    await expect(count("seo")).resolves.toBe(2);
    await expect(count("unknown")).resolves.toBe(0);
  });

  it("counts the assignments of a taxonomy's terms in a collection", async () => {
    const term = (slug: string) => ({
      id: uuidv7(),
      taxonomy: "tags",
      slug,
      name: slug,
      description: null,
      parent: null,
      position: null,
      createdAt: TIME,
      updatedAt: TIME,
    });
    const a = term("a");
    const b = term("b");
    for (const t of [a, b]) await insertTerm(session(), t);
    await setEntryTerms(session(), await book("draft", {}), "tags", [a.id, b.id]);
    await setEntryTerms(session(), await book("published", {}), "tags", [a.id]);
    await expect(countTermAssignments(session(), "books", "tags")).resolves.toBe(3);
    await expect(countTermAssignments(session(), "books", "sizes")).resolves.toBe(0);
  });
});
