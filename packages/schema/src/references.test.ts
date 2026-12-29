import { describe, expect, it } from "vitest";
import { type CollectionInput, CollectionSchema } from "./collection.ts";
import { findReferenceIssues } from "./references.ts";
import { SingletonSchema } from "./singleton.ts";
import { TaxonomySchema } from "./taxonomy.ts";

const collection = (input: Partial<CollectionInput> & { slug: string }) =>
  CollectionSchema.parse({
    labels: { singular: "Item", plural: "Items" },
    fields: [],
    ...input,
  });

const tags = TaxonomySchema.parse({ slug: "tags", labels: { singular: "Tag", plural: "Tags" } });

describe("findReferenceIssues", () => {
  it("accepts a collection that relates to itself", () => {
    const posts = collection({
      slug: "posts",
      fields: [
        { name: "related", label: "Related", type: "relation", to: "posts", multiple: true },
      ],
    });
    expect(findReferenceIssues({ collections: [posts], taxonomies: [], singletons: [] })).toEqual(
      [],
    );
  });

  it("accepts collections that relate to each other", () => {
    const authors = collection({
      slug: "authors",
      fields: [{ name: "books", label: "Books", type: "relation", to: "books", multiple: true }],
    });
    const books = collection({
      slug: "books",
      fields: [{ name: "writer", label: "Writer", type: "relation", to: "authors" }],
    });
    expect(
      findReferenceIssues({ collections: [authors, books], taxonomies: [], singletons: [] }),
    ).toEqual([]);
  });

  it("reports unknown collections and taxonomies, also inside groups and singletons", () => {
    const posts = collection({
      slug: "posts",
      supports: { taxonomies: ["tags", "categories"] },
      fields: [
        { name: "size", label: "Size", type: "term", taxonomy: "tags" },
        {
          name: "variants",
          label: "Variants",
          type: "group",
          multiple: true,
          fields: [
            { name: "color", label: "Color", type: "term", taxonomy: "colors" },
            { name: "product", label: "Product", type: "relation", to: "products" },
          ],
        },
      ],
    });
    const footer = SingletonSchema.parse({
      slug: "footer",
      label: "Footer",
      fields: [{ name: "page", label: "Page", type: "relation", to: "pages" }],
    });
    expect(
      findReferenceIssues({ collections: [posts], taxonomies: [tags], singletons: [footer] }),
    ).toEqual([
      {
        kind: "collection",
        slug: "posts",
        path: ["supports", "taxonomies", 1],
        message: 'Unknown taxonomy: "categories"',
      },
      {
        kind: "collection",
        slug: "posts",
        path: ["fields", 1, "fields", 0, "taxonomy"],
        message: 'Unknown taxonomy: "colors"',
      },
      {
        kind: "collection",
        slug: "posts",
        path: ["fields", 1, "fields", 1, "to"],
        message: 'Unknown collection: "products"',
      },
      {
        kind: "singleton",
        slug: "footer",
        path: ["fields", 0, "to"],
        message: 'Unknown collection: "pages"',
      },
    ]);
  });
});

describe("findReferenceIssues with unavailable definitions", () => {
  it("names the field and says what to do", () => {
    const notes = CollectionSchema.parse({
      slug: "notes",
      labels: { singular: "Note", plural: "Notes" },
      fields: [{ name: "related", label: "Related", type: "relation", to: "posts" }],
      supports: { taxonomies: ["tags"] },
    });
    const issues = findReferenceIssues(
      { collections: [notes], taxonomies: [], singletons: [] },
      {
        collections: new Map([
          ["posts", "is disabled; enable posts in cms.config.ts or remove the field"],
        ]),
        taxonomies: new Map([["tags", "is disabled with posts; enable posts or remove it"]]),
      },
    );
    expect(issues.map((issue) => issue.message)).toEqual([
      'supports.taxonomies points to the taxonomy "tags", which is disabled with posts; enable posts or remove it',
      'Field "related" points to the collection "posts", which is disabled; enable posts in cms.config.ts or remove the field',
    ]);
  });
});
