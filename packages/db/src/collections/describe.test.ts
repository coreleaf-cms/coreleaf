import { MAX_COLUMN_NAME_LENGTH, MAX_SLUG_LENGTH } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { describeCollection, describeSingleton } from "./describe.ts";
import { createTableSetStatements } from "./dialect.ts";
import { everyField, storeInfo } from "./fixtures.test-data.ts";

const columnsOf = (set: ReturnType<typeof describeCollection>, table: string) =>
  set.tables.find((t) => t.name === table)?.columns.map((c) => c.name);

describe("describeCollection", () => {
  const set = describeCollection(everyField);

  it("creates the main table plus one table per multiple field or group", () => {
    expect(set.tables.map((t) => [t.name, t.role])).toEqual([
      ["cms_c_every_field", "main"],
      ["cms_c_every_field__colors", "join"],
      ["cms_c_every_field__related", "join"],
      ["cms_c_every_field__gallery", "join"],
      ["cms_c_every_field__tags", "join"],
      ["cms_c_every_field__variants", "child"],
    ]);
  });

  it("maps single fields and single groups to snake_case columns of the main table", () => {
    expect(columnsOf(set, "cms_c_every_field")).toEqual([
      "entry_id",
      "title",
      "body",
      "ratio",
      "stock",
      "price",
      "featured",
      "birthday",
      "starts_at",
      "color",
      "writer",
      "cover",
      "size",
      "website",
      "contact",
      "venue__lat",
      "venue__lng",
      "venue__address",
      "seo__meta_title",
      "seo__image",
      "seo__robots",
      "seo__place__lat",
      "seo__place__lng",
      "seo__place__address",
    ]);
  });

  it("keeps every field column nullable", () => {
    const main = set.tables[0];
    const required = main?.columns.filter((c) => c.notNull).map((c) => c.name);
    expect(required).toEqual(["entry_id"]);
  });

  it("records the field path of every value column", () => {
    const main = set.tables[0];
    expect(main?.columns.find((c) => c.name === "seo__meta_title")?.field).toEqual([
      "seo",
      "metaTitle",
    ]);
    expect(set.tables.find((t) => t.role === "child")?.field).toEqual(["variants"]);
  });

  it("uses hashed constraint names", () => {
    for (const table of set.tables) {
      const names = [
        table.primaryKey.name,
        ...table.foreignKeys.map((fk) => fk.name),
        ...table.indexes.map((i) => i.name),
      ];
      for (const name of names) expect(name).toMatch(/^cms_(pk|fk|ix|uq)_[0-9a-f]{16}$/);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it("fits every identifier in 63 bytes at the contract limits", () => {
    const longField = "a".repeat(MAX_COLUMN_NAME_LENGTH);
    const longSet = describeCollection({
      slug: "s".repeat(MAX_SLUG_LENGTH),
      labels: { singular: "S", plural: "S" },
      fields: [
        { name: longField, label: "A", type: "media", multiple: true },
        {
          name: `b${"c".repeat(MAX_COLUMN_NAME_LENGTH - 1)}`,
          label: "B",
          type: "group",
          fields: [{ name: "d".repeat(MAX_COLUMN_NAME_LENGTH), label: "D", type: "text" }],
        },
      ],
    });
    for (const table of longSet.tables) {
      expect(table.name.length).toBeLessThanOrEqual(63);
      for (const column of table.columns) expect(column.name.length).toBeLessThanOrEqual(63);
    }
  });

  it("validates its input", () => {
    expect(() => describeCollection({ ...everyField, slug: "Bad Slug" })).toThrow();
  });
});

describe("describeSingleton", () => {
  const set = describeSingleton(storeInfo);

  it("keys the main table and its child tables by locale", () => {
    expect(set.tables.map((t) => t.name)).toEqual([
      "cms_s_store_info",
      "cms_s_store_info__hours",
      "cms_s_store_info__socials",
    ]);
    expect(set.tables[0]?.primaryKey.columns).toEqual(["locale"]);
    expect(set.tables[1]?.foreignKeys[0]).toMatchObject({
      columns: ["locale"],
      table: "cms_s_store_info",
      foreignColumns: ["locale"],
      onDelete: "cascade",
    });
  });
});

describe.each(["sqlite", "postgres"] as const)("DDL for %s", (dialect) => {
  it("matches the snapshot for every field type", () => {
    expect(createTableSetStatements(dialect, describeCollection(everyField))).toMatchSnapshot();
  });

  it("matches the snapshot for a singleton", () => {
    expect(createTableSetStatements(dialect, describeSingleton(storeInfo))).toMatchSnapshot();
  });
});
