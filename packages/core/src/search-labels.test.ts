import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionOf, uuidv7 } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";

/** Entry search ignoring case and accents, and the runs that keep its labels (ADR 0017). */

const books = (slugSource: string): CollectionInput => ({
  slug: "books",
  labels: { singular: "Book", plural: "Books" },
  fields: [
    { name: "title", label: "Title", type: "text" },
    { name: "writer", label: "Writer", type: "text" },
  ],
  slugSource,
});

const actor = { actor: SYSTEM_ACTOR };

describe.each(testDialects())("search labels on %s", (dialect) => {
  let test: TestDatabase;
  let snapshots: string;
  let logs: string[];

  /** A boot: the registry over the same database, with `books` by its source. */
  async function boot(slugSource = "title"): Promise<{
    registry: SchemaRegistry;
    entries: EntriesService;
  }> {
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [books(slugSource)],
      snapshotDirectory: snapshots,
      logger: { info: (message) => logs.push(message), warn: (message) => logs.push(message) },
    });
    return { registry, entries: createEntriesService({ database: test.database, registry }) };
  }

  const find = async (entries: EntriesService, q: string) =>
    (await entries.list("books", { q, orderBy: "slug", direction: "asc" }, actor)).items
      .map((entry) => entry.slug)
      .sort();

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    snapshots = mkdtempSync(join(tmpdir(), "cms-search-labels-"));
    logs = [];
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(snapshots, { recursive: true, force: true });
  });

  it("finds entries ignoring case, accents and repeated spaces", async () => {
    const { entries } = await boot();
    await entries.create("books", { values: { title: "José  y el Niño" } }, actor);
    await entries.create("books", { values: { title: "Pingüinos de Façade" } }, actor);
    expect(await find(entries, "jose")).toEqual(["jose-y-el-nino"]);
    expect(await find(entries, "  Y EL   NINO ")).toEqual(["jose-y-el-nino"]);
    expect(await find(entries, "pinguinos de facade")).toEqual(["pinguinos-de-facade"]);
    // The label follows an update of its source.
    const [book] = (await entries.list("books", { q: "pinguinos" }, actor)).items;
    await entries.update(
      "books",
      book?.id ?? "",
      { values: { title: "Ñandúes" }, slug: "pinguinos-de-facade" },
      actor,
    );
    expect(await find(entries, "nandues")).toEqual(["pinguinos-de-facade"]);
    expect(await find(entries, "facade")).toEqual(["pinguinos-de-facade"]); // by its slug
  });

  it("labels nothing on a second start when every label is current", async () => {
    const first = await boot();
    await first.entries.create("books", { values: { title: "Uno" } }, actor);
    // The first run records the source; the entry already had its label.
    expect(await first.registry.updateSearchLabels()).toEqual([
      { collection: "books", entries: 1 },
    ]);
    expect(await first.registry.updateSearchLabels()).toEqual([]);

    logs = [];
    const second = await boot();
    expect(await second.registry.updateSearchLabels()).toEqual([]);
    expect(logs.filter((line) => line.startsWith("Search labels"))).toEqual([]);
  });

  it("labels entries written without one, and finds them by slug until then", async () => {
    const { registry, entries } = await boot();
    await registry.updateSearchLabels();
    const time = new Date().toISOString();
    const id = uuidv7();
    // Written past the entries service, like rows from before the column existed.
    await registry.collections.require("books").repository.insert(
      sessionOf(test.database),
      {
        id,
        collection: "books",
        slug: "el-arbol",
        slugManual: false,
        status: "draft",
        author: null,
        locale: "en",
        parent: null,
        position: null,
        template: null,
        createdAt: time,
        updatedAt: time,
        publishedAt: null,
        deletedAt: null,
        version: 1,
      },
      { title: "El Árbol Mágico" },
    );
    expect(await find(entries, "magico")).toEqual([]);
    expect(await find(entries, "el-arbol")).toEqual(["el-arbol"]);

    expect(await registry.updateSearchLabels()).toEqual([{ collection: "books", entries: 1 }]);
    expect(await find(entries, "MÁGICO")).toEqual(["el-arbol"]);
    expect(logs).toContain(
      'Search labels of collection "books": computing 1 entries without a label',
    );
    expect(logs).toContain('Search labels of collection "books": done, 1 entries labelled');
  });

  it("labels every entry again when the slug source changes", async () => {
    const first = await boot("title");
    for (const n of [1, 2, 3]) {
      await first.entries.create(
        "books",
        { values: { title: `Title ${n}`, writer: `Zoë ${n}` } },
        actor,
      );
    }
    await first.registry.updateSearchLabels();
    expect(await find(first.entries, "zoe")).toEqual([]);

    const second = await boot("writer");
    expect(await second.registry.updateSearchLabels()).toEqual([
      { collection: "books", entries: 3 },
    ]);
    expect(await find(second.entries, "zoe")).toHaveLength(3);
    expect(await find(second.entries, "title 1")).toEqual([]);
  });

  it("completes on the next start a run that stopped halfway", async () => {
    const first = await boot("title");
    for (const n of [1, 2, 3, 4, 5]) {
      await first.entries.create(
        "books",
        { values: { title: `Title ${n}`, writer: `Zoë ${n}` } },
        actor,
      );
    }
    await first.registry.updateSearchLabels();

    const second = await boot("writer");
    let batches = 0;
    await expect(
      second.registry.updateSearchLabels({
        batchSize: 2,
        afterBatch: async () => {
          batches += 1;
          if (batches === 1) throw new Error("stopped");
        },
      }),
    ).rejects.toThrow("stopped");
    // The first batch is written; the rest still has the old labels.
    expect(await find(second.entries, "zoe")).toHaveLength(2);

    logs = [];
    const third = await boot("writer");
    expect(await third.registry.updateSearchLabels({ batchSize: 2 })).toEqual([
      { collection: "books", entries: 3 },
    ]);
    expect(logs[0]).toContain(", resuming");
    expect(await find(third.entries, "zoe")).toHaveLength(5);
    expect(await third.registry.updateSearchLabels()).toEqual([]);
  });
});
