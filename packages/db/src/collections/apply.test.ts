import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CollectionInput, CollectionSchema, type FieldInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execute, select } from "../internal/raw.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "../testing.ts";
import { uuidv7 } from "../uuid.ts";
import { type ApplyOptions, applyMigration, readDefinition } from "./apply.ts";
import { definitionHash } from "./hash.ts";
import { type PlanOptions, planMigration } from "./plan.ts";
import { fromDatabaseValue } from "./values.ts";

const options = [
  { value: "red", label: "Red" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
];

const base: FieldInput[] = [
  { name: "title", label: "Title", type: "text" },
  { name: "cover", label: "Cover", type: "media" },
  { name: "price", label: "Price", type: "number", decimals: 2 },
  { name: "stock", label: "Stock", type: "number", integer: true },
  { name: "color", label: "Color", type: "select", options },
  { name: "colors", label: "Colors", type: "select", options, multiple: true },
  {
    name: "seo",
    label: "SEO",
    type: "group",
    fields: [
      { name: "robots", label: "Robots", type: "select", options },
      { name: "tags", label: "Tags", type: "select", options, multiple: true },
    ],
  },
  {
    name: "variants",
    label: "Variants",
    type: "group",
    multiple: true,
    fields: [{ name: "sku", label: "SKU", type: "text" }],
  },
];

const items = (fields: FieldInput[]): CollectionInput => ({
  slug: "items",
  labels: { singular: "Item", plural: "Items" },
  fields,
});

/** `base` with fields replaced (or removed with `null`) by name. */
function withFields(changes: Record<string, FieldInput | null>, extra: FieldInput[] = []) {
  return [
    ...base.flatMap((f) => {
      const change = changes[f.name];
      return change === undefined ? [f] : change === null ? [] : [change];
    }),
    ...extra,
  ];
}

describe.each(testDialects())("applyMigration on %s", (dialect) => {
  let test: TestDatabase;
  let snapshots: string;
  let entry: string;
  let media: string;

  const now = () => (dialect === "sqlite" ? String(Date.now()) : `'${new Date().toISOString()}'`);
  const run = (statement: string) => execute(test.database, statement);
  const rows = <Row>(statement: string) => select<Row>(test.database, statement);

  async function migrate(
    previous: FieldInput[] | undefined,
    next: FieldInput[] | undefined,
    planOptions?: PlanOptions,
    applyOptions: ApplyOptions = {},
  ) {
    const plan = planMigration(
      {
        kind: "collection",
        previous: previous === undefined ? undefined : items(previous),
        next: next === undefined ? undefined : items(next),
      },
      planOptions,
    );
    return applyMigration(test.database, plan, { snapshotDirectory: snapshots, ...applyOptions });
  }

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    snapshots = mkdtempSync(join(tmpdir(), "cms-snapshots-"));
    const created = await migrate(undefined, base);
    expect(created.status).toBe("applied");

    entry = uuidv7();
    media = uuidv7();
    await run(
      `insert into cms_media (id, storage_key, filename, mime, size, created_at, updated_at) values ('${media}', 'k', 'a.png', 'image/png', 1, ${now()}, ${now()})`,
    );
    await run(
      `insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at) values ('${entry}', 'items', 'a', 'draft', 'en', ${now()}, ${now()})`,
    );
    const price = dialect === "sqlite" ? "1999" : "'19.99'";
    await run(
      `insert into cms_c_items (entry_id, title, cover, price, stock, color, seo__robots, seo__tags) values ('${entry}', 'Hello', '${media}', ${price}, 7, 'blue', 'green', '["red","blue"]')`,
    );
    await run(
      `insert into cms_c_items__colors (entry_id, value, position) values ('${entry}', 'red', 0), ('${entry}', 'blue', 1)`,
    );
    await run(
      `insert into cms_c_items__variants (entry_id, id, position, sku) values ('${entry}', '${uuidv7()}', 0, 'S-1')`,
    );
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(snapshots, { recursive: true, force: true });
  });

  type ItemRow = Partial<
    Record<
      | "title"
      | "name"
      | "cover"
      | "featured"
      | "price"
      | "stock"
      | "color"
      | "seo__robots"
      | "seo__tags",
      unknown
    >
  >;
  const main = async (): Promise<ItemRow> => {
    const [row] = await rows<ItemRow>("select * from cms_c_items");
    return row ?? {};
  };

  it("stores the definition and records the migration", async () => {
    const stored = await readDefinition(test.database, "collection", "items");
    expect(stored?.source).toBe("runtime");
    expect(stored?.definition).toMatchObject({ slug: "items" });
    const history = await rows<{ target_slug: string; from_hash: string | null }>(
      "select target_slug, from_hash from cms_schema_migrations",
    );
    expect(history).toEqual([{ target_slug: "items", from_hash: null }]);
  });

  it("does nothing when the definition did not change", async () => {
    await expect(migrate(base, base)).resolves.toEqual({ status: "unchanged" });
  });

  it("applies additive changes without confirmation and backfills defaults", async () => {
    const result = await migrate(base, [
      ...base,
      { name: "featured", label: "Featured", type: "boolean", default: true },
      { name: "sizes", label: "Sizes", type: "select", options, multiple: true, default: ["red"] },
    ]);
    expect(result.status).toBe("applied");
    expect(fromDatabaseValue(dialect, { kind: "boolean" }, (await main()).featured)).toBe(true);
    await expect(rows("select value from cms_c_items__sizes")).resolves.toEqual([{ value: "red" }]);
  });

  it("asks for confirmation before a destructive change and changes nothing", async () => {
    const result = await migrate(base, withFields({ title: null }));
    expect(result.status).toBe("needsConfirmation");
    expect((await main()).title).toBe("Hello");
  });

  it("takes a snapshot before a confirmed destructive change", async () => {
    const result = await migrate(
      base,
      withFields({ title: null, cover: null }),
      {},
      { confirm: true },
    );
    if (result.status !== "applied") throw new Error(result.status);
    const row = await main();
    expect(row).not.toHaveProperty("title");
    expect(row).not.toHaveProperty("cover");
    // Join and child rows survive the rebuild of the main table.
    await expect(rows("select count(*) as n from cms_c_items__colors")).resolves.toEqual([
      { n: dialect === "sqlite" ? 2 : "2" },
    ]);
    const snapshot = result.snapshot;
    if (snapshot?.dialect === "sqlite") {
      expect(existsSync(snapshot.file)).toBe(true);
    } else {
      expect(snapshot?.tables.map((t) => t.table)).toEqual(["cms_c_items"]);
      const copy = snapshot?.tables[0]?.copy ?? "";
      await expect(rows(`select title from cms_snapshots."${copy}"`)).resolves.toEqual([
        { title: "Hello" },
      ]);
    }
  });

  it("keeps only the newest snapshots", async () => {
    let fields = base;
    for (const name of ["title", "cover", "price"]) {
      const next = fields.filter((f) => f.name !== name);
      const result = await migrate(fields, next, {}, { confirm: true, keepSnapshots: 2 });
      expect(result.status).toBe("applied");
      fields = next;
    }
    const kept = await rows<{ snapshot: string | null }>(
      "select snapshot from cms_schema_migrations order by applied_at, id",
    );
    expect(kept.map((r) => r.snapshot !== null)).toEqual([false, false, true, true]);
  });

  it("renames columns, tables and group columns without losing data", async () => {
    const result = await migrate(
      base,
      withFields({
        title: { name: "name", label: "Name", type: "text" },
        colors: { name: "tones", label: "Tones", type: "select", options, multiple: true },
        variants: { ...(base[7] as object), name: "options" } as FieldInput,
      }),
      {
        renames: [
          { from: "title", to: "name" },
          { from: "colors", to: "tones" },
          { from: "variants", to: "options" },
        ],
      },
      { confirm: true },
    );
    expect(result.status).toBe("applied");
    expect((await main()).name).toBe("Hello");
    await expect(rows("select value from cms_c_items__tones order by position")).resolves.toEqual([
      { value: "red" },
      { value: "blue" },
    ]);
    await expect(rows("select sku from cms_c_items__options")).resolves.toEqual([{ sku: "S-1" }]);
    // The renamed tables can be renamed back: index and constraint names were recomputed.
    const back = await migrate(
      withFields({
        title: { name: "name", label: "Name", type: "text" },
        colors: { name: "tones", label: "Tones", type: "select", options, multiple: true },
        variants: { ...(base[7] as object), name: "options" } as FieldInput,
      }),
      base,
      {
        renames: [
          { from: "name", to: "title" },
          { from: "tones", to: "colors" },
          { from: "options", to: "variants" },
        ],
      },
      { confirm: true },
    );
    expect(back.status).toBe("applied");
  });

  it("rescales numbers", async () => {
    const result = await migrate(
      base,
      withFields({
        price: { name: "price", label: "Price", type: "number", decimals: 4 },
        stock: { name: "stock", label: "Stock", type: "number", decimals: 1 },
      }),
      {},
      { confirm: true },
    );
    expect(result.status).toBe("applied");
    const row = await main();
    expect(fromDatabaseValue(dialect, { kind: "decimal", decimals: 4 }, row.price)).toBe("19.9900");
    expect(fromDatabaseValue(dialect, { kind: "decimal", decimals: 1 }, row.stock)).toBe("7.0");
  });

  it("wraps text in a rich text document", async () => {
    await migrate(
      base,
      withFields({ title: { name: "title", label: "Title", type: "richText" } }),
      {},
      {
        confirm: true,
      },
    );
    expect(fromDatabaseValue(dialect, { kind: "json" }, (await main()).title)).toEqual({
      type: "doc",
      version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
    });
  });

  it("moves a single value to a join table and wraps a group select in a list", async () => {
    const result = await migrate(
      base,
      withFields({
        cover: { name: "cover", label: "Cover", type: "media", multiple: true },
        seo: {
          ...(base[6] as object),
          fields: [
            { name: "robots", label: "Robots", type: "select", options, multiple: true },
            { name: "tags", label: "Tags", type: "select", options, multiple: true },
          ],
        } as FieldInput,
      }),
      {},
      { confirm: true },
    );
    expect(result.status).toBe("applied");
    await expect(rows("select media_id, position from cms_c_items__cover")).resolves.toEqual([
      { media_id: media, position: dialect === "sqlite" ? 0 : "0" },
    ]);
    const row = await main();
    expect(row).not.toHaveProperty("cover");
    expect(fromDatabaseValue(dialect, { kind: "json" }, row.seo__robots)).toEqual(["green"]);
  });

  it("reassigns or clears removed select options in every storage", async () => {
    const keep = options.filter((o) => o.value !== "blue");
    const result = await migrate(
      base,
      withFields({
        color: { name: "color", label: "Color", type: "select", options: keep },
        colors: { name: "colors", label: "Colors", type: "select", options: keep, multiple: true },
        seo: {
          ...(base[6] as object),
          fields: [
            { name: "robots", label: "Robots", type: "select", options: keep },
            { name: "tags", label: "Tags", type: "select", options: keep, multiple: true },
          ],
        } as FieldInput,
      }),
      {
        optionChanges: [
          { field: "color", from: "blue", to: null },
          { field: "colors", from: "blue", to: "red" },
          { field: "seo.tags", from: "blue", to: "green" },
        ],
      },
      { confirm: true },
    );
    expect(result.status).toBe("applied");
    const row = await main();
    expect(row.color).toBeNull();
    expect(fromDatabaseValue(dialect, { kind: "json" }, row.seo__tags)).toEqual(["red", "green"]);
    // "blue" became "red", which the entry already had: no duplicate is left.
    await expect(rows("select value from cms_c_items__colors")).resolves.toEqual([
      { value: "red" },
    ]);
  });

  it("adds, renames and removes the three columns of a location, keeping its data", async () => {
    const venue: FieldInput = { name: "venue", label: "Venue", type: "location" };
    const added = await migrate(base, withFields({}, [venue]));
    expect(added.status).toBe("applied");
    await run(
      `update cms_c_items set venue__lat = 40.416775, venue__lng = -3.70379, venue__address = 'Sol'`,
    );
    const renamed = await migrate(
      withFields({}, [venue]),
      withFields({}, [{ ...venue, name: "place" }]),
      { renames: [{ from: "venue", to: "place" }] },
      { confirm: true },
    );
    expect(renamed.status).toBe("applied");
    await expect(
      rows("select place__lat, place__lng, place__address from cms_c_items"),
    ).resolves.toEqual([{ place__lat: 40.416775, place__lng: -3.70379, place__address: "Sol" }]);
    const removed = await migrate(
      withFields({}, [{ ...venue, name: "place" }]),
      base,
      {},
      { confirm: true },
    );
    expect(removed.status).toBe("applied");
    expect(Object.keys(await main()).some((column) => column.startsWith("place__"))).toBe(false);
  });

  it("refuses to change a field to or from a location", async () => {
    const plan = planMigration({
      kind: "collection",
      previous: items(base),
      next: items(withFields({ title: { name: "title", label: "Title", type: "location" } })),
    });
    expect(plan.refusals).toEqual([
      expect.objectContaining({
        field: "title",
        message: expect.stringContaining("from text to location"),
      }),
    ]);
  });

  it("refuses plans with values that cannot be converted", async () => {
    const huge = dialect === "sqlite" ? "999999999999999999" : "'9999999999999999.99'";
    await run(`update cms_c_items set price = ${huge}`);
    const result = await migrate(
      base,
      withFields({ price: { name: "price", label: "Price", type: "number", decimals: 3 } }),
      {},
      { confirm: true },
    );
    expect(result.status).toBe("notApplicable");
  });

  it("edits a legacy collection whose stored definition predates additive defaults", async () => {
    const stored = await readDefinition(test.database, "collection", "items");
    if (stored === null) throw new Error("Missing collection");
    const legacy: Record<string, unknown> = { ...CollectionSchema.parse(stored.definition) };
    delete legacy["archive"];
    const json = JSON.stringify(legacy).replaceAll("'", "''");
    await run(
      `UPDATE cms_collections SET definition = '${json}', hash = '${definitionHash(legacy)}' WHERE slug = 'items'`,
    );
    const next = [...base, { name: "note", label: "Note", type: "text" } satisfies FieldInput];
    const plan = planMigration({
      kind: "collection",
      previous: legacy as unknown as CollectionInput,
      next: items(next),
    });
    expect(plan.previousHash).not.toBe(definitionHash(legacy));
    const applied = await applyMigration(test.database, plan, { snapshotDirectory: snapshots });
    expect(applied.status).toBe("applied");
    expect((await readDefinition(test.database, "collection", "items"))?.definition).toMatchObject({
      archive: false,
    });
    expect(await rows<{ title: string }>("SELECT title FROM cms_c_items")).toEqual([
      { title: "Hello" },
    ]);
  });

  it("refuses a legacy row changed after the plan was made", async () => {
    const original = items(base);
    const legacy: Record<string, unknown> = { ...CollectionSchema.parse(original) };
    delete legacy["archive"];
    legacy["labels"] = { singular: "Changed", plural: "Changed" };
    const json = JSON.stringify(legacy).replaceAll("'", "''");
    await run(
      `UPDATE cms_collections SET definition = '${json}', hash = '${definitionHash(legacy)}' WHERE slug = 'items'`,
    );
    await expect(
      migrate(base, [...base, { name: "note", label: "Note", type: "text" }]),
    ).rejects.toThrow(/changed since the plan was made/);
  });

  it("refuses a stored definition whose hash was not updated", async () => {
    await run("UPDATE cms_collections SET hash = 'inconsistent' WHERE slug = 'items'");
    await expect(
      migrate(base, [...base, { name: "note", label: "Note", type: "text" }]),
    ).rejects.toThrow(/changed since the plan was made/);
  });

  it("refuses a plan made from an outdated definition", async () => {
    await migrate(base, [...base, { name: "a", label: "A", type: "text" }]);
    await expect(migrate(base, [...base, { name: "b", label: "B", type: "text" }])).rejects.toThrow(
      /changed since the plan was made/,
    );
  });

  it("removes a collection with its tables, entries and definition", async () => {
    await run(
      `insert into cms_slug_history (id, subject_type, subject_id, slug, changed_at) values ('${uuidv7()}', 'entry', '${entry}', 'old', ${now()})`,
    );
    await run(
      `insert into cms_revisions (id, entry_id, status, data, created_at) values ('${uuidv7()}', '${entry}', 'draft', '{}', ${now()})`,
    );
    await run(
      `insert into cms_routes (id, locale, path, kind, entry_id) values ('${uuidv7()}', 'en', '/items/one', 'entry', '${entry}')`,
    );
    await run(
      `insert into cms_routes (id, locale, path, kind, collection) values ('${uuidv7()}', 'en', '/items', 'archive', 'items')`,
    );
    const result = await migrate(base, undefined, {}, { confirm: true });
    expect(result.status).toBe("applied");
    await expect(readDefinition(test.database, "collection", "items")).resolves.toBeNull();
    await expect(rows("select id from cms_entries")).resolves.toEqual([]);
    await expect(rows("select id from cms_slug_history")).resolves.toEqual([]);
    // SQLite migrates with foreign keys off: rows that point to the entries go explicitly.
    await expect(rows("select id from cms_revisions")).resolves.toEqual([]);
    await expect(rows("select id from cms_routes")).resolves.toEqual([]);
    await expect(rows("select * from cms_c_items")).rejects.toThrow();
  });
});
