import type { CollectionInput, FieldInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execute } from "../internal/raw.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "../testing.ts";
import { uuidv7 } from "../uuid.ts";
import { describeCollection } from "./describe.ts";
import { createTableSetStatements } from "./dialect.ts";
import { type PlanOptions, planMigration } from "./plan.ts";
import { previewMigration } from "./preview.ts";
import { toDatabaseValue } from "./values.ts";

const options = [
  { value: "red", label: "Red" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
];

const fields: FieldInput[] = [
  { name: "title", label: "Title", type: "text" },
  { name: "price", label: "Price", type: "number", decimals: 2 },
  { name: "color", label: "Color", type: "select", options },
  { name: "colors", label: "Colors", type: "select", options, multiple: true },
  {
    name: "seo",
    label: "SEO",
    type: "group",
    fields: [{ name: "robots", label: "Robots", type: "select", options, multiple: true }],
  },
];

const collection = (list: FieldInput[]): CollectionInput => ({
  slug: "items",
  labels: { singular: "Item", plural: "Items" },
  fields: list,
});

/** `fields` with one field replaced. */
const replace = (name: string, field: FieldInput | null): FieldInput[] =>
  fields.flatMap((f) => (f.name === name ? (field === null ? [] : [field]) : [f]));

describe.each(testDialects())("previewMigration on %s", (dialect) => {
  let test: TestDatabase;
  const ids: string[] = [];

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    const set = describeCollection(collection(fields));
    for (const statement of createTableSetStatements(dialect, set)) {
      await execute(test.database, statement);
    }
    const now = dialect === "sqlite" ? Date.now() : new Date().toISOString();
    await execute(
      test.database,
      `insert into cms_collections (slug, definition, hash, source, created_at, updated_at) values ('items', '{}', 'h', 'code', '${now}', '${now}')`,
    );
    const rows = [
      { title: "A", price: "10.00", color: "red", colors: ["red", "blue"], robots: ["blue"] },
      { title: "B", price: "9999999999999999.99", color: "blue", colors: [], robots: [] },
      { title: null, price: null, color: null, colors: ["green"], robots: ["red", "green"] },
    ];
    ids.length = 0;
    for (const [i, row] of rows.entries()) {
      const id = uuidv7();
      ids.push(id);
      await execute(
        test.database,
        `insert into cms_entries (id, collection, slug, status, locale, created_at, updated_at) values ('${id}', 'items', 'e${i}', 'draft', 'en', '${now}', '${now}')`,
      );
      const price = toDatabaseValue(dialect, { kind: "decimal", decimals: 2 }, row.price);
      const value = (v: unknown) => (v === null ? "null" : `'${String(v)}'`);
      await execute(
        test.database,
        `insert into cms_c_items (entry_id, title, price, color, seo__robots) values ('${id}', ${value(row.title)}, ${value(price)}, ${value(row.color)}, '${JSON.stringify(row.robots)}')`,
      );
      for (const [position, color] of row.colors.entries()) {
        await execute(
          test.database,
          `insert into cms_c_items__colors (entry_id, value, position) values ('${id}', '${color}', ${position})`,
        );
      }
    }
  });
  afterEach(async () => {
    await test.dispose();
  });

  const preview = (next: FieldInput[], planOptions?: PlanOptions) =>
    previewMigration(
      test.database,
      planMigration(
        { kind: "collection", previous: collection(fields), next: collection(next) },
        planOptions,
      ),
    );

  it("reports additive plans as applicable and not destructive", async () => {
    const result = await preview([
      ...fields,
      { name: "stock", label: "Stock", type: "number", default: 1 },
    ]);
    expect(result.destructive).toBe(false);
    expect(result.applicable).toBe(true);
    expect(result.steps.map((s) => s.rows)).toEqual([0, 3]);
  });

  it("counts the values a drop removes", async () => {
    const result = await preview(replace("title", null));
    expect(result.destructive).toBe(true);
    expect(result.steps[0]?.rows).toBe(2);
  });

  it("counts the rows of a renamed table", async () => {
    const result = await preview(
      replace("colors", { ...(fields[3] as object), name: "tones" } as FieldInput),
      {
        renames: [{ from: "colors", to: "tones" }],
      },
    );
    expect(result.steps[0]).toMatchObject({ rows: 3, destructive: true });
  });

  it("lists values that would overflow a rescale", async () => {
    const result = await preview(
      replace("price", { name: "price", label: "Price", type: "number", decimals: 4 }),
    );
    const [step] = result.steps;
    expect(step?.rows).toBe(2);
    expect(step?.failureCount).toBe(1);
    expect(step?.failures).toEqual([{ key: ids[1], value: "9999999999999999.99" }]);
    expect(result.applicable).toBe(false);
    expect(result.problems).toEqual(['1 value(s) of "price" cannot be converted']);
  });

  it("counts option usage in single, join and JSON list storage", async () => {
    const keep = options.filter((o) => o.value === "red");
    const result = await preview([
      fields[0] as FieldInput,
      fields[1] as FieldInput,
      { ...(fields[2] as object), options: keep } as FieldInput,
      { ...(fields[3] as object), options: keep } as FieldInput,
      {
        ...(fields[4] as object),
        fields: [
          { name: "robots", label: "Robots", type: "select", options: keep, multiple: true },
        ],
      } as FieldInput,
    ]);
    expect(result.steps.map((s) => s.usage)).toEqual([
      [
        { value: "blue", rows: 1 },
        { value: "green", rows: 0 },
      ],
      [
        { value: "blue", rows: 1 },
        { value: "green", rows: 1 },
      ],
      [
        { value: "blue", rows: 1 },
        { value: "green", rows: 1 },
      ],
    ]);
    expect(result.applicable).toBe(false);
    expect(result.problems).toHaveLength(5);
  });

  it("treats removing an unused option as additive", async () => {
    const field = { ...(fields[2] as object), options: options.slice(0, 2) } as FieldInput;
    const result = await preview(replace("color", field));
    expect(result.destructive).toBe(false);
    expect(result.applicable).toBe(true);
  });

  it("accepts a plan once every used option has a decision", async () => {
    const field = { ...(fields[2] as object), options: options.slice(0, 1) } as FieldInput;
    const result = await preview(replace("color", field), {
      optionChanges: [{ field: "color", from: "blue", to: "red" }],
    });
    expect(result.destructive).toBe(true);
    expect(result.applicable).toBe(true);
  });

  it("reports refusals as problems", async () => {
    const result = await preview(replace("title", { name: "title", label: "T", type: "number" }));
    expect(result.applicable).toBe(false);
    expect(result.problems[0]).toMatch(/from text to number is not supported/);
  });
});
