import { describe, expect, it } from "vitest";
import { CollectionSchema } from "./collection.ts";
import { parseFilters } from "./filters.ts";

const collection = CollectionSchema.parse({
  slug: "filter-fixture",
  labels: { singular: "Fixture", plural: "Fixtures" },
  fields: [
    { name: "title", label: "Title", type: "text" },
    { name: "price", label: "Price", type: "number", decimals: 2, filterable: true },
    { name: "bedrooms", label: "Bedrooms", type: "number", integer: true, filterable: true },
    {
      name: "kind",
      label: "Type",
      type: "select",
      options: [
        { value: "house", label: "House" },
        { value: "flat", label: "Flat" },
      ],
      filterable: true,
    },
    { name: "available", label: "Available", type: "boolean", filterable: true },
    { name: "listed", label: "Listed", type: "date", mode: "date", filterable: true },
    { name: "area", label: "Area", type: "term", taxonomy: "areas", filterable: true },
    { name: "place", label: "Place", type: "location", filterable: true },
  ],
});

describe("public filters", () => {
  it("normalizes ranges, sorted selections, booleans and bounding boxes", () => {
    const parsed = parseFilters(collection.fields, {
      "filter.price.min": "0010.50",
      "filter.kind": ["house", "flat", "house"],
      "filter.available": "false",
      "filter.place.bbox": " 10, -20, 30, 40 ",
      "filter.listed.max": "2026-12-10",
      "filter.area": ["centro"],
    });
    expect(parsed.issues).toEqual([]);
    expect(parsed.params).toMatchObject({
      "filter.price.min": ["10.5"],
      "filter.kind": ["flat", "house"],
      "filter.available": ["false"],
      "filter.place.bbox": ["10,-20,30,40"],
    });
    expect(parsed.filters).toHaveLength(6);
  });
  it("rejects undeclared fields, malformed values, reversed ranges and repeated scalar values", () => {
    for (const raw of [
      { "filter.title": "x" },
      { "filter.unknown": "x" },
      { "filter.kind": "bad" },
      { "filter.price.min": "NaN" },
      { "filter.bedrooms.min": "1.5" },
      { "filter.price.min": "10", "filter.price.max": "2" },
      { "filter.available": "maybe" },
      { "filter.listed.min": "2026-02-30" },
      { "filter.place.bbox": "20,0,10,1" },
      { "filter.price.min": ["1", "2"] },
      { "filter.price.nope": "2" },
    ]) {
      expect(
        parseFilters(collection.fields, raw).issues.length,
        JSON.stringify(raw),
      ).toBeGreaterThan(0);
    }
  });
  it("drops an invalid field whole while keeping other valid filters", () => {
    const result = parseFilters(collection.fields, {
      "filter.price.min": "broken",
      "filter.price.max": "20",
      "filter.kind": "house",
      tracking: "x",
    });
    expect(result.params).toEqual({ "filter.kind": ["house"] });
  });
  it("refuses filterable text and nested group fields", () => {
    const base = { slug: "items", labels: { singular: "Item", plural: "Items" } };
    expect(
      CollectionSchema.safeParse({
        ...base,
        fields: [{ name: "title", label: "Title", type: "text", filterable: true }],
      }).success,
    ).toBe(false);
    expect(
      CollectionSchema.safeParse({
        ...base,
        fields: [
          {
            name: "group",
            label: "Group",
            type: "group",
            fields: [{ name: "price", label: "Price", type: "number", filterable: true }],
          },
        ],
      }).success,
    ).toBe(false);
  });
});
