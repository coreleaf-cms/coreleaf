import type { CollectionInput, FieldInput } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { isDestructiveStep, type MigrationStep, type PlanOptions, planMigration } from "./plan.ts";

const options = [
  { value: "red", label: "Red" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
];

const collection = (fields: FieldInput[]): CollectionInput => ({
  slug: "items",
  labels: { singular: "Item", plural: "Items" },
  fields,
});

const title: FieldInput = { name: "title", label: "Title", type: "text" };
const seo: FieldInput = {
  name: "seo",
  label: "SEO",
  type: "group",
  fields: [{ name: "metaTitle", label: "Meta title", type: "text" }],
};
const variants: FieldInput = {
  name: "variants",
  label: "Variants",
  type: "group",
  multiple: true,
  fields: [{ name: "sku", label: "SKU", type: "text" }],
};

function plan(previous: FieldInput[], next: FieldInput[], planOptions?: PlanOptions) {
  return planMigration(
    { kind: "collection", previous: collection(previous), next: collection(next) },
    planOptions,
  );
}

/** The steps without the table descriptions, which other tests cover. */
const summary = (steps: MigrationStep[]) => steps.map(describeStep);

function describeStep(step: MigrationStep): string {
  switch (step.op) {
    case "createIndex":
    case "dropIndex":
      return `${step.op} ${step.table}.${step.index.columns.join(",")}`;
    case "createTable":
      return `createTable ${step.table.name}`;
    case "addColumn":
      return `addColumn ${step.table}.${step.column.name}${step.foreignKey ? " fk" : ""}${step.index ? " ix" : ""}`;
    case "dropColumn":
      return `dropColumn ${step.table}.${step.column}`;
    case "renameColumn":
      return `renameColumn ${step.table}.${step.from} → ${step.to}`;
    case "dropTable":
      return `dropTable ${step.table}`;
    case "renameTable":
      return `renameTable ${step.from} → ${step.to}`;
    case "backfill":
      return `backfill ${step.table}.${step.column} = ${JSON.stringify(step.value)}`;
    case "backfillJoin":
      return `backfillJoin ${step.table} = ${step.values.join(",")}`;
    case "convertColumn":
      return `convertColumn ${step.table}.${step.column} ${step.conversion}`;
    case "moveToJoinTable":
      return `moveToJoinTable ${step.table}.${step.column} → ${step.join.name}`;
    case "replaceOptions":
      return `replaceOptions ${step.storage} ${step.table}.${step.column} ${JSON.stringify(step.changes)}`;
  }
}

describe("planMigration: whole definitions", () => {
  it("creates every table of a new collection", () => {
    const result = planMigration({ kind: "collection", next: collection([title, variants]) });
    expect(summary(result.steps)).toEqual([
      "createTable cms_c_items",
      "createTable cms_c_items__variants",
    ]);
    expect(result.previousHash).toBeNull();
    expect(result.nextHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("drops every table of a removed collection, children first", () => {
    const result = planMigration({ kind: "collection", previous: collection([title, variants]) });
    expect(summary(result.steps)).toEqual([
      "dropTable cms_c_items__variants",
      "dropTable cms_c_items",
    ]);
  });

  it("has no steps when nothing changed", () => {
    const result = plan([title, seo], [title, seo]);
    expect(result.steps).toEqual([]);
    expect(result.previousHash).toBe(result.nextHash);
  });

  it("has no steps but a new hash when only labels or rules change", () => {
    const result = plan([title], [{ ...title, label: "Name", required: true, maxLength: 80 }]);
    expect(result.steps).toEqual([]);
    expect(result.refusals).toEqual([]);
    expect(result.previousHash).not.toBe(result.nextHash);
  });

  it("plans singletons keyed by locale", () => {
    const singleton = (fields: FieldInput[]) => ({ slug: "site", label: "Site", fields });
    const result = planMigration({
      kind: "singleton",
      previous: singleton([title]),
      next: singleton([title, { ...variants }]),
    });
    expect(summary(result.steps)).toEqual(["createTable cms_s_site__variants"]);
    const [step] = result.steps;
    expect(step?.op === "createTable" && step.table.columns[0]?.name).toBe("locale");
  });

  it("refuses a slug change", () => {
    expect(() =>
      planMigration({
        kind: "collection",
        previous: collection([]),
        next: { ...collection([]), slug: "other" },
      }),
    ).toThrow(/Slugs differ/);
  });
});

describe("planMigration: additive changes", () => {
  it("adds columns, with foreign keys and indexes for references", () => {
    const result = plan(
      [title],
      [
        title,
        { name: "cover", label: "Cover", type: "media" },
        { name: "price", label: "Price", type: "number", decimals: 2, default: "9.90" },
      ],
    );
    expect(summary(result.steps)).toEqual([
      "addColumn cms_c_items.cover fk ix",
      "addColumn cms_c_items.price",
      'backfill cms_c_items.price = "9.90"',
    ]);
    expect(result.steps.every((s) => isDestructiveStep(s) === false)).toBe(true);
  });

  it("adds join tables and backfills a multiple select default", () => {
    const result = plan(
      [title],
      [
        title,
        {
          name: "colors",
          label: "Colors",
          type: "select",
          options,
          multiple: true,
          default: ["red"],
        },
        { name: "related", label: "Related", type: "relation", to: "items", multiple: true },
      ],
    );
    expect(summary(result.steps)).toEqual([
      "createTable cms_c_items__colors",
      "backfillJoin cms_c_items__colors = red",
      "createTable cms_c_items__related",
    ]);
  });

  it("adds a single group as prefixed columns and a multiple group as a child table", () => {
    expect(summary(plan([title], [title, seo, variants]).steps)).toEqual([
      "addColumn cms_c_items.seo__meta_title",
      "createTable cms_c_items__variants",
    ]);
  });

  it("adds a subfield to a multiple group, backfilling the child rows", () => {
    const next = {
      ...variants,
      fields: [
        { name: "sku", label: "SKU", type: "text" },
        { name: "stock", label: "Stock", type: "number", integer: true, default: 0 },
      ],
    } as FieldInput;
    const result = plan([variants], [next]);
    expect(summary(result.steps)).toEqual([
      "addColumn cms_c_items__variants.stock",
      "backfill cms_c_items__variants.stock = 0",
    ]);
    expect(result.steps[1]).toMatchObject({ key: "id", field: "variants.stock" });
  });
});

describe("planMigration: drops and renames", () => {
  it("drops columns and tables", () => {
    const tags: FieldInput = {
      name: "tags",
      label: "Tags",
      type: "term",
      taxonomy: "tags",
      multiple: true,
    };
    expect(summary(plan([title, seo, variants, tags], []).steps)).toEqual([
      "dropColumn cms_c_items.title",
      "dropColumn cms_c_items.seo__meta_title",
      "dropTable cms_c_items__variants",
      "dropTable cms_c_items__tags",
    ]);
  });

  it("renames columns, tables and the prefixed columns of a group", () => {
    const result = plan(
      [title, seo, variants],
      [
        { ...title, name: "name" },
        { ...seo, name: "meta" },
        { ...variants, name: "options" },
      ],
      {
        renames: [
          { from: "title", to: "name" },
          { from: "seo", to: "meta" },
          { from: "variants", to: "options" },
        ],
      },
    );
    expect(result.refusals).toEqual([]);
    expect(summary(result.steps)).toEqual([
      "renameColumn cms_c_items.title → name",
      "renameColumn cms_c_items.seo__meta_title → meta__meta_title",
      "renameTable cms_c_items__variants → cms_c_items__options",
    ]);
  });

  it("renames a subfield inside a renamed group", () => {
    const meta = {
      ...seo,
      name: "meta",
      fields: [{ name: "title", label: "Title", type: "text" }],
    } as FieldInput;
    const result = plan([seo], [meta], {
      renames: [
        { from: "seo", to: "meta" },
        { from: "seo.metaTitle", to: "meta.title" },
      ],
    });
    expect(summary(result.steps)).toEqual([
      "renameColumn cms_c_items.seo__meta_title → meta__title",
    ]);
  });

  it("refuses to move a field between groups with a rename", () => {
    const emptySeo = {
      ...seo,
      fields: [{ name: "other", label: "Other", type: "text" }],
    } as FieldInput;
    const result = plan([seo], [emptySeo, { ...title, name: "name" }], {
      renames: [{ from: "seo.metaTitle", to: "name" }],
    });
    expect(result.refusals.map((r) => r.message)).toEqual([
      '"seo.metaTitle" cannot be renamed to "name": a field can only be renamed within its group',
    ]);
  });

  it("treats a field without a rename as a drop plus an add", () => {
    expect(summary(plan([title], [{ ...title, name: "name" }]).steps)).toEqual([
      "addColumn cms_c_items.name",
      "dropColumn cms_c_items.title",
    ]);
  });

  it.each([
    [{ from: "missing", to: "name" }, /does not exist/],
    [{ from: "title", to: "missing" }, /does not exist/],
    [{ from: "seo.metaTitle", to: "name" }, /still exists/],
  ])("refuses the rename %o", (rename, message) => {
    const result = plan([title, seo], [{ ...title, name: "name" }, seo], { renames: [rename] });
    expect(result.refusals.map((r) => r.message).join("\n")).toMatch(message);
  });
});

describe("planMigration: type changes", () => {
  it("converts text to rich text", () => {
    const result = plan(
      [{ name: "body", label: "Body", type: "text" }],
      [{ name: "body", label: "Body", type: "richText" }],
    );
    expect(summary(result.steps)).toEqual(["convertColumn cms_c_items.body wrapRichText"]);
  });

  it.each([
    [{ integer: true }, { decimals: 2 }],
    [{ decimals: 0 }, { decimals: 2 }],
    [{ decimals: 2 }, { decimals: 4 }],
  ])("rescales a number from %o to %o", (from, to) => {
    const result = plan(
      [{ name: "n", label: "N", type: "number", ...from }],
      [{ name: "n", label: "N", type: "number", ...to }],
    );
    expect(summary(result.steps)).toEqual(["convertColumn cms_c_items.n rescale"]);
  });

  it.each([
    [{ decimals: 4 }, { decimals: 2 }],
    [{}, { decimals: 2 }],
    [{ decimals: 2 }, { integer: true }],
    [{}, { integer: true }],
    [{ integer: true }, {}],
  ])("refuses a number change from %o to %o", (from, to) => {
    const result = plan(
      [{ name: "n", label: "N", type: "number", ...from }],
      [{ name: "n", label: "N", type: "number", ...to }],
    );
    expect(result.steps).toEqual([]);
    expect(result.refusals).toHaveLength(1);
  });

  it("moves a single field to a join table when it becomes multiple", () => {
    const result = plan(
      [{ name: "cover", label: "Cover", type: "media" }],
      [{ name: "cover", label: "Cover", type: "media", multiple: true }],
    );
    expect(summary(result.steps)).toEqual([
      "moveToJoinTable cms_c_items.cover → cms_c_items__cover",
    ]);
    expect(result.steps[0]).toMatchObject({ valueColumn: "media_id" });
  });

  it("turns a select inside a group into a JSON list when it becomes multiple", () => {
    const group = (multiple: boolean) =>
      ({
        ...seo,
        fields: [{ name: "robots", label: "Robots", type: "select", options, multiple }],
      }) as FieldInput;
    expect(summary(plan([group(false)], [group(true)]).steps)).toEqual([
      "convertColumn cms_c_items.seo__robots wrapList",
    ]);
  });

  it.each([
    ["multiple to single", { type: "media", multiple: true }, { type: "media" }],
    ["rich text to text", { type: "richText" }, { type: "text" }],
    ["text to number", { type: "text" }, { type: "number" }],
    ["date mode", { type: "date", mode: "date" }, { type: "date" }],
    ["relation target", { type: "relation", to: "items" }, { type: "relation", to: "pages" }],
    ["taxonomy", { type: "term", taxonomy: "tags" }, { type: "term", taxonomy: "sizes" }],
  ])("refuses %s", (_label, from, to) => {
    const result = plan(
      [{ name: "f", label: "F", ...from } as FieldInput],
      [{ name: "f", label: "F", ...to } as FieldInput],
    );
    expect(result.refusals).toHaveLength(1);
  });

  it("refuses changes between single and multiple groups", () => {
    const result = plan([seo], [{ ...seo, multiple: true } as FieldInput]);
    expect(result.refusals[0]?.message).toMatch(/single and a multiple group/);
  });
});

describe("planMigration: removed select options", () => {
  const color = (values: string[], multiple = false): FieldInput => ({
    name: "color",
    label: "Color",
    type: "select",
    multiple,
    options: options.filter((o) => values.includes(o.value)),
  });

  it("asks for a decision about each removed option", () => {
    const result = plan([color(["red", "blue", "green"])], [color(["red"])]);
    expect(summary(result.steps)).toEqual([
      'replaceOptions value cms_c_items.color [{"from":"blue"},{"from":"green"}]',
    ]);
    expect(isDestructiveStep(result.steps[0] as MigrationStep)).toBe("ifUsed");
  });

  it("records reassignments and nulls", () => {
    const result = plan([color(["red", "blue", "green"], true)], [color(["red"], true)], {
      optionChanges: [
        { field: "color", from: "blue", to: "red" },
        { field: "color", from: "green", to: null },
      ],
    });
    expect(summary(result.steps)).toEqual([
      'replaceOptions join cms_c_items__color.value [{"from":"blue","to":"red"},{"from":"green","to":null}]',
    ]);
  });

  it("refuses reassignments to a missing option or for an option that was not removed", () => {
    const result = plan([color(["red", "blue"])], [color(["red"])], {
      optionChanges: [
        { field: "color", from: "blue", to: "green" },
        { field: "color", from: "red", to: null },
      ],
    });
    expect(result.refusals.map((r) => r.message)).toEqual([
      'Option "green" does not exist in "color"',
      'Option change "red" does not match a removed option',
    ]);
  });

  it("is not a migration when only labels change", () => {
    const relabeled = {
      ...color(["red"]),
      options: [{ value: "red", label: "Crimson" }],
    } as FieldInput;
    expect(plan([color(["red"])], [relabeled]).steps).toEqual([]);
  });
});
