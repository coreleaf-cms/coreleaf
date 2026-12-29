import { describe, expect, it } from "vitest";
import { DefinitionError } from "./define.ts";
import { DEFAULT_ENTRY_ORDER, q, queryLimitIssues } from "./queries.ts";

describe("q", () => {
  it("describes each query, with the defaults filled in", () => {
    expect(q.entries("posts")).toEqual({
      kind: "entries",
      collection: "posts",
      limit: 10,
      order: DEFAULT_ENTRY_ORDER,
      terms: {},
      paginate: false,
      expand: [],
      related: [],
      fields: [],
    });
    expect(q.entry("pages", { slug: "about" }, { expand: ["related"] })).toEqual({
      kind: "entry",
      collection: "pages",
      ref: { slug: "about" },
      expand: ["related"],
    });
    expect(q.singleton("contact")).toEqual({ kind: "singleton", slug: "contact" });
    expect(q.menu("header")).toEqual({ kind: "menu", location: "header" });
    expect(q.terms("tags")).toEqual({ kind: "terms", taxonomy: "tags" });
  });

  it("refuses what is not in the vocabulary: an order by any field, a nested expand, a bad slug", () => {
    expect(() =>
      // @ts-expect-error: only publishedAt, title and position
      q.entries("posts", { order: { by: "price", direction: "asc" } }),
    ).toThrow(DefinitionError);
    expect(() => q.entries("posts", { expand: ["author.posts"] })).toThrow(DefinitionError);
    expect(() => q.entries("posts", { expand: ["related", "related"] })).toThrow(DefinitionError);
    expect(() => q.entries("Not A Slug")).toThrow(DefinitionError);
    // At most four relation filters, each on a field name, to the page or one entry.
    const to = { field: "species", to: "page" } as const;
    expect(() => q.entries("posts", { related: [to, to, to, to, to] })).toThrow(DefinitionError);
    // At most ten summary fields, each once.
    expect(() => q.entries("posts", { fields: ["code", "code"] })).toThrow(DefinitionError);
    expect(() =>
      q.entries("posts", { fields: Array.from({ length: 11 }, (_, i) => `f${i}`) }),
    ).toThrow(DefinitionError);
    expect(() =>
      // @ts-expect-error: "page" or an entry's id or slug
      q.entries("posts", { related: [{ field: "species", to: "site" }] }),
    ).toThrow(DefinitionError);
    expect(() => q.entries("posts", { limit: 0 })).toThrow(DefinitionError);
    expect(() => q.entry("pages", { id: "" })).toThrow(DefinitionError);
  });

  it("leaves a limit past 100 to the limits' check, which the core runs at activation", () => {
    expect(q.entries("posts", { limit: 500 })).toMatchObject({ limit: 500 });
  });
});

describe("queryLimitIssues", () => {
  const many = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`q${i}`, q.terms("tags")]));

  it("allows ten queries in the template and ten in the layout", () => {
    expect(queryLimitIssues(many(10), many(10))).toEqual([]);
  });

  it("refuses more than ten, a limit past 100 and two paginated queries", () => {
    expect(
      queryLimitIssues(
        { ...many(10), big: q.entries("posts", { limit: 101, paginate: true }) },
        { more: q.entries("news", { paginate: true }) },
      ),
    ).toEqual([
      { code: "too_many_queries", in: "template", count: 11 },
      { code: "limit_too_big", in: "template", query: "big", limit: 101 },
      { code: "too_many_paginated", queries: ["template.big", "layout.more"] },
    ]);
  });
});
