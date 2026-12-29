import { describe, expect, it } from "vitest";
import { TaxonomySchema, termPathOf } from "./taxonomy.ts";

const tags = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };

describe("TaxonomySchema", () => {
  it("is flat by default", () => {
    expect(TaxonomySchema.parse(tags).hierarchical).toBe(false);
  });

  it("accepts a hierarchical taxonomy", () => {
    const categories = { ...tags, slug: "categories", hierarchical: true, description: "Topics" };
    expect(TaxonomySchema.parse(categories).hierarchical).toBe(true);
  });

  it.each([
    ["invalid slug", { ...tags, slug: "Tags" }],
    ["slug too long", { ...tags, slug: "a".repeat(25) }],
    ["missing labels", { slug: "tags" }],
    ["unknown property", { ...tags, fields: [] }],
  ])("rejects: %s", (_label, input) => {
    expect(TaxonomySchema.safeParse(input).success).toBe(false);
  });

  it("gives terms flat public paths unless routing is off", () => {
    const parsed = TaxonomySchema.parse(tags);
    expect(parsed.routing).toBe(true);
    expect(termPathOf(parsed, "news")).toBe("/tags/news");
    const internal = TaxonomySchema.parse({ ...tags, slug: "api", routing: false });
    expect(termPathOf(internal, "news")).toBeNull();
  });
});
