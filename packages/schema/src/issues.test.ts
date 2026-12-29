import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type CollectionInput, collectionToEntrySchema } from "./collection.ts";
import { issuesFromZod } from "./issues.ts";

const products: CollectionInput = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true, maxLength: 5 },
    { name: "price", label: "Price", type: "number", decimals: 2, min: 1, max: 100 },
    {
      name: "tags",
      label: "Tags",
      type: "select",
      multiple: true,
      options: [{ value: "a", label: "A" }],
    },
    { name: "released", label: "Released", type: "date", mode: "date" },
    {
      name: "gallery",
      label: "Gallery",
      type: "group",
      multiple: true,
      min: 1,
      fields: [{ name: "alt", label: "Alt", type: "text", required: true }],
    },
  ],
};

function issues(input: Record<string, unknown>, mode: "draft" | "publish" = "publish") {
  const result = collectionToEntrySchema(products, { mode }).safeParse(input);
  if (result.success) return [];
  return issuesFromZod(result.error, input, ["values"]).map(({ message: _, ...rest }) => rest);
}

describe("issuesFromZod", () => {
  it("names a missing required value `required`, and a wrong one by Zod's code", () => {
    expect(issues({ gallery: [{}] })).toEqual([
      { path: ["values", "title"], code: "required" },
      { path: ["values", "gallery", 0, "alt"], code: "required" },
    ]);
    // Zod names a missing option `invalid_value`: it is `required` too.
    const kinds = z.object({ kind: z.enum(["sale", "rent"]) });
    const missing = kinds.safeParse({});
    if (missing.success) throw new Error("expected a failure");
    expect(issuesFromZod(missing.error, {}).map((issue) => issue.code)).toEqual(["required"]);
    expect(issues({ title: 3, gallery: [{ alt: "x" }] })).toEqual([
      { path: ["values", "title"], code: "invalid_type", params: { expected: "string" } },
    ]);
  });

  it("keeps the parameters a translated message needs", () => {
    expect(issues({ title: "too long", gallery: [] })).toEqual([
      {
        path: ["values", "title"],
        code: "too_big",
        params: { maximum: 5, origin: "string", inclusive: true },
      },
      {
        path: ["values", "gallery"],
        code: "too_small",
        params: { minimum: 1, origin: "array", inclusive: true },
      },
    ]);
    expect(issues({ title: "x", released: "5/12/2026", gallery: [{ alt: "a" }] })).toEqual([
      { path: ["values", "released"], code: "invalid_format", params: { format: "date" } },
    ]);
  });

  it("gives the package's own rules their codes", () => {
    const base = { title: "x", gallery: [{ alt: "a" }] };
    expect(issues({ ...base, price: "1.234" })).toEqual([
      { path: ["values", "price"], code: "decimal", params: { decimals: 2 } },
    ]);
    expect(issues({ ...base, price: "0.50" })).toEqual([
      {
        path: ["values", "price"],
        code: "too_small",
        params: { minimum: 1, origin: "number", inclusive: true },
      },
    ]);
    expect(issues({ ...base, tags: ["a", "a"] })).toEqual([
      { path: ["values", "tags"], code: "duplicate" },
    ]);
    expect(issues({ ...base, extra: 1 })).toEqual([
      { path: ["values"], code: "unrecognized_keys", params: { keys: ["extra"] } },
    ]);
  });

  it("checks nothing required in draft mode", () => {
    expect(issues({}, "draft")).toEqual([]);
  });

  it("keeps the message, for logs", () => {
    const result = z.object({ a: z.string() }).safeParse({});
    if (result.success) throw new Error("expected a failure");
    expect(issuesFromZod(result.error, {})[0]?.message).toMatch(/expected string/);
  });
});
