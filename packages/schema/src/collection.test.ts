import { describe, expect, it } from "vitest";
import {
  archivePathOf,
  type CollectionInput,
  CollectionSchema,
  collectionToEntrySchema,
  FIELD_TYPES,
  FieldSchema,
  fieldPlacement,
  fieldRolesOf,
  hasManualOrder,
  IMAGE_FIELD,
  isMultiline,
  isPublicField,
  MAX_URL_LENGTH,
  RESERVED_FIELD_NAMES,
  routePatternOf,
  SUMMARY_FIELD,
  withoutInternal,
} from "./collection.ts";
import { createContentRegistry } from "./registry.ts";

const posts = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true, maxLength: 120 },
    { name: "body", label: "Body", type: "richText" },
    { name: "readingTime", label: "Minutes", type: "number", integer: true, min: 1 },
    { name: "featured", label: "Featured", type: "boolean" },
    { name: "eventDate", label: "Date", type: "date", mode: "date" },
    {
      name: "format",
      label: "Format",
      type: "select",
      options: [
        { value: "standard", label: "Standard" },
        { value: "video", label: "Video" },
      ],
    },
    { name: "writer", label: "Writer", type: "relation", to: "authors", required: true },
    { name: "gallery", label: "Gallery", type: "media", multiple: true, accept: ["image/*"] },
    { name: "season", label: "Season", type: "term", taxonomy: "seasons" },
    { name: "website", label: "Website", type: "url" },
    { name: "contact", label: "Contact", type: "email" },
    { name: "venue", label: "Venue", type: "location" },
    {
      name: "links",
      label: "Links",
      type: "group",
      multiple: true,
      max: 3,
      fields: [
        { name: "url", label: "URL", type: "text", required: true },
        { name: "label", label: "Label", type: "text" },
      ],
    },
  ],
  routing: { pattern: "/blog/:year/:slug" },
  supports: { revisions: true, drafts: true, taxonomies: ["categories", "tags"] },
} satisfies CollectionInput;

const doc = {
  type: "doc",
  version: 1,
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
};

describe("CollectionSchema", () => {
  it("accepts a complete collection", () => {
    const result = CollectionSchema.safeParse(posts);
    expect(result.error?.issues).toBeUndefined();
  });

  it("applies defaults", () => {
    const collection = CollectionSchema.parse({
      slug: "pages",
      labels: { singular: "Page", plural: "Pages" },
      fields: [{ name: "title", label: "Title", type: "text" }],
    });
    expect(collection.supports).toEqual({
      revisions: true,
      drafts: true,
      hierarchical: false,
      sortable: false,
      taxonomies: [],
    });
    expect(collection.routing).toBeUndefined();
    // A manual order: sortable, or hierarchical among siblings.
    expect(hasManualOrder(collection)).toBe(false);
    for (const supports of [{ sortable: true }, { hierarchical: true }]) {
      expect(
        hasManualOrder(
          CollectionSchema.parse({
            slug: "pages",
            labels: { singular: "Page", plural: "Pages" },
            fields: [{ name: "title", label: "Title", type: "text" }],
            supports,
          }),
        ),
      ).toBe(true);
    }
    expect(collection.fields[0]?.required).toBe(false);
  });

  it("covers every field type", () => {
    expect(new Set(posts.fields.map((f) => f.type))).toEqual(new Set(FIELD_TYPES));
  });

  const base = { slug: "posts", labels: { singular: "a", plural: "b" }, fields: [] };

  it.each([
    ["slug with uppercase", { ...base, slug: "Posts" }],
    ["slug with trailing hyphen", { ...base, slug: "posts-" }],
    ["missing labels", { slug: "posts", fields: [] }],
    ["empty plural label", { ...base, labels: { singular: "a", plural: "" } }],
    ["unknown property", { ...base, icon: "x" }],
    ["routing without leading /", { ...base, routing: { pattern: "blog/:slug" } }],
    ["routing without :slug or :id", { ...base, routing: { pattern: "/blog/:year" } }],
    ["routing with invalid segment", { ...base, routing: { pattern: "/Blog/:slug" } }],
    ["routing with unknown param", { ...base, routing: { pattern: "/:lang/:slug" } }],
    ["routing under /media", { ...base, routing: { pattern: "/media/:slug" } }],
    ["routing under /api", { ...base, routing: { pattern: "/api/:id" } }],
    ["invalid taxonomy", { ...base, supports: { taxonomies: ["Tags"] } }],
    [
      "duplicate fields",
      {
        ...base,
        fields: [
          { name: "title", label: "a", type: "text" },
          { name: "title", label: "b", type: "text" },
        ],
      },
    ],
  ])("rejects: %s", (_label, input) => {
    expect(CollectionSchema.safeParse(input).success).toBe(false);
  });

  it("rejects a slug longer than 24 characters", () => {
    expect(CollectionSchema.safeParse({ ...base, slug: "a".repeat(24) }).success).toBe(true);
    expect(CollectionSchema.safeParse({ ...base, slug: "a".repeat(25) }).success).toBe(false);
  });

  it("accepts hierarchical collections", () => {
    const parsed = CollectionSchema.parse({ ...base, supports: { hierarchical: true } });
    expect(parsed.supports.hierarchical).toBe(true);
  });

  it("accepts only the entry's own route params (ADR 0016)", () => {
    const withField = CollectionSchema.safeParse({
      ...base,
      fields: [{ name: "lang", label: "Language", type: "text" }],
      routing: { pattern: "/:lang/:slug" },
    });
    expect(withField.success).toBe(false);
    for (const pattern of ["/:id", "/:year/:month/:day/:slug", "/news/:slug"]) {
      expect(CollectionSchema.safeParse({ ...base, routing: { pattern } }).success).toBe(true);
    }
    expect(
      CollectionSchema.safeParse({ ...base, routing: { pattern: "/:slug/:slug" } }).success,
    ).toBe(false);
  });

  it("accepts :path only in hierarchical collections, and not with :slug", () => {
    const hierarchical = { ...base, supports: { hierarchical: true } };
    expect(
      CollectionSchema.safeParse({ ...hierarchical, routing: { pattern: "/:path" } }).success,
    ).toBe(true);
    expect(CollectionSchema.safeParse({ ...base, routing: { pattern: "/:path" } }).success).toBe(
      false,
    );
    expect(
      CollectionSchema.safeParse({ ...hierarchical, routing: { pattern: "/:path/:slug" } }).success,
    ).toBe(false);
  });

  it("defaults the URL pattern to /<slug>/:slug, and false means no URL", () => {
    const parsed = CollectionSchema.parse(base);
    expect(routePatternOf(parsed)).toBe(`/${parsed.slug}/:slug`);
    expect(routePatternOf(CollectionSchema.parse({ ...base, routing: false }))).toBeNull();
    expect(
      routePatternOf(CollectionSchema.parse({ ...base, routing: { pattern: "/:slug" } })),
    ).toBe("/:slug");
  });

  it("accepts renamedFrom on fields and subfields", () => {
    const parsed = CollectionSchema.parse({
      ...base,
      fields: [
        { name: "headline", label: "Headline", type: "text", renamedFrom: "title" },
        {
          name: "seo",
          label: "SEO",
          type: "group",
          fields: [{ name: "summary", label: "Summary", type: "text", renamedFrom: "description" }],
        },
      ],
    });
    expect(parsed.fields[0]?.renamedFrom).toBe("title");
    expect(
      FieldSchema.safeParse({ name: "a", label: "A", type: "text", renamedFrom: "Bad Name" })
        .success,
    ).toBe(false);
  });
});

describe("FieldSchema", () => {
  it("measures the name length in snake_case", () => {
    const field = (name: string) => FieldSchema.safeParse({ name, label: "A", type: "text" });
    expect(field("a".repeat(30)).success).toBe(true);
    expect(field("a".repeat(31)).success).toBe(false);
    // 28 characters in camelCase, 32 in snake_case.
    expect(field("aBcDeFghijklmnopqrstuvwxyzab").success).toBe(false);
  });

  it.each([
    ["text", { type: "text", maxLength: 5, default: "hello" }],
    ["number", { type: "number", integer: true, default: 3 }],
    ["decimal", { type: "number", decimals: 2, default: "9.99" }],
    ["boolean", { type: "boolean", default: false }],
    ["date", { type: "date", mode: "date", default: "2026-12-04" }],
    ["select", { type: "select", options: [{ value: "a", label: "A" }], default: "a" }],
    [
      "multiple select",
      { type: "select", multiple: true, options: [{ value: "a", label: "A" }], default: ["a"] },
    ],
  ])("accepts a valid %s default", (_label, field) => {
    const result = FieldSchema.safeParse({ name: "f", label: "F", ...field });
    expect(result.error?.issues).toBeUndefined();
  });

  it.each([
    ["text too long", { type: "text", maxLength: 2, default: "hello" }],
    ["non-integer", { type: "number", integer: true, default: 1.5 }],
    ["decimal as a JS number", { type: "number", decimals: 2, default: 9.99 }],
    ["date in the wrong mode", { type: "date", mode: "date", default: "2026-12-04T10:00:00Z" }],
    ["unknown option", { type: "select", options: [{ value: "a", label: "A" }], default: "b" }],
    ["default on a relation", { type: "relation", to: "posts", default: "x" }],
    ["default on rich text", { type: "richText", default: "x" }],
  ])("rejects an invalid default: %s", (_label, field) => {
    expect(FieldSchema.safeParse({ name: "f", label: "F", ...field }).success).toBe(false);
  });

  it.each(RESERVED_FIELD_NAMES)("rejects the reserved field name %s", (name) => {
    expect(FieldSchema.safeParse({ name, label: "A", type: "text" }).success).toBe(false);
  });

  it.each([
    ["unknown type", { name: "a", label: "A", type: "color" }],
    ["reserved name", { name: "slug", label: "A", type: "text" }],
    ["non-camelCase name", { name: "my_field", label: "A", type: "text" }],
    ["missing label", { name: "a", type: "text" }],
    ["minLength > maxLength", { name: "a", label: "A", type: "text", minLength: 5, maxLength: 2 }],
    ["min > max", { name: "a", label: "A", type: "number", min: 5, max: 2 }],
    ["select without options", { name: "a", label: "A", type: "select", options: [] }],
    [
      "select with repeated values",
      {
        name: "a",
        label: "A",
        type: "select",
        options: [
          { value: "x", label: "X" },
          { value: "x", label: "Y" },
        ],
      },
    ],
    ["relation without target", { name: "a", label: "A", type: "relation" }],
    ["media with invalid MIME type", { name: "a", label: "A", type: "media", accept: ["imagen"] }],
    ["date with invalid mode", { name: "a", label: "A", type: "date", mode: "time" }],
    ["option foreign to the type", { name: "a", label: "A", type: "boolean", options: [] }],
    ["decimals above 6", { name: "a", label: "A", type: "number", decimals: 7 }],
    ["negative decimals", { name: "a", label: "A", type: "number", decimals: -1 }],
    [
      "integer with decimals",
      { name: "a", label: "A", type: "number", integer: true, decimals: 2 },
    ],
    ["term without taxonomy", { name: "a", label: "A", type: "term" }],
    ["term with invalid taxonomy", { name: "a", label: "A", type: "term", taxonomy: "Sizes" }],
    ["group without fields", { name: "a", label: "A", type: "group", fields: [] }],
    [
      "richText inside a group",
      {
        name: "a",
        label: "A",
        type: "group",
        fields: [{ name: "b", label: "B", type: "richText" }],
      },
    ],
    [
      "group inside a group",
      {
        name: "a",
        label: "A",
        type: "group",
        fields: [
          {
            name: "b",
            label: "B",
            type: "group",
            fields: [{ name: "c", label: "C", type: "text" }],
          },
        ],
      },
    ],
    [
      "duplicate subfields",
      {
        name: "a",
        label: "A",
        type: "group",
        fields: [
          { name: "b", label: "B", type: "text" },
          { name: "b", label: "B2", type: "text" },
        ],
      },
    ],
    [
      "subfield named like a child table key",
      {
        name: "a",
        label: "A",
        type: "group",
        fields: [{ name: "id", label: "Id", type: "text" }],
      },
    ],
    [
      "reserved subfield name",
      {
        name: "a",
        label: "A",
        type: "group",
        fields: [{ name: "position", label: "P", type: "number" }],
      },
    ],
    [
      "min on a single group",
      {
        name: "a",
        label: "A",
        type: "group",
        min: 1,
        fields: [{ name: "b", label: "B", type: "text" }],
      },
    ],
    [
      "group min > max",
      {
        name: "a",
        label: "A",
        type: "group",
        multiple: true,
        min: 3,
        max: 2,
        fields: [{ name: "b", label: "B", type: "text" }],
      },
    ],
  ])("rejects: %s", (_label, input) => {
    expect(FieldSchema.safeParse(input).success).toBe(false);
  });

  it("allows relation, term and media inside a group", () => {
    const result = FieldSchema.safeParse({
      name: "variants",
      label: "Variants",
      type: "group",
      multiple: true,
      fields: [
        { name: "size", label: "Size", type: "term", taxonomy: "sizes" },
        { name: "image", label: "Image", type: "media" },
        { name: "related", label: "Related", type: "relation", to: "products" },
      ],
    });
    expect(result.error?.issues).toBeUndefined();
  });

  it.each([
    { name: "b", label: "B", type: "relation", to: "posts", multiple: true },
    { name: "b", label: "B", type: "media", multiple: true },
    { name: "b", label: "B", type: "term", taxonomy: "tags", multiple: true },
  ])("rejects a multiple $type inside a group", (subfield) => {
    const result = FieldSchema.safeParse({
      name: "a",
      label: "A",
      type: "group",
      fields: [subfield],
    });
    expect(result.error?.issues.map((i) => i.path)).toEqual([["fields", 0, "multiple"]]);
  });

  it("explains why multiple references are refused inside a group", () => {
    const result = FieldSchema.safeParse({
      name: "variants",
      label: "Variants",
      type: "group",
      fields: [{ name: "images", label: "Images", type: "media", multiple: true }],
    });
    expect(result.error?.issues[0]?.path).toEqual(["fields", 0, "multiple"]);
    expect(result.error?.issues[0]?.message).toMatch(/separate collection/);
  });

  it("allows a multiple select inside a group", () => {
    const result = FieldSchema.safeParse({
      name: "variants",
      label: "Variants",
      type: "group",
      multiple: true,
      fields: [
        {
          name: "colors",
          label: "Colors",
          type: "select",
          multiple: true,
          options: [
            { value: "red", label: "Red" },
            { value: "blue", label: "Blue" },
          ],
        },
      ],
    });
    expect(result.error?.issues).toBeUndefined();
  });
});

describe("collectionToEntrySchema", () => {
  const schema = collectionToEntrySchema(posts);
  const validEntry = {
    title: "Hello world",
    body: doc,
    readingTime: 3,
    featured: true,
    eventDate: "2026-12-04",
    format: "video",
    writer: "author-1",
    gallery: ["media-1", "media-2"],
    season: "term-1",
    links: [{ url: "https://example.com", label: "Example" }],
  };

  it("accepts a valid entry", () => {
    expect(schema.safeParse(validEntry).error?.issues).toBeUndefined();
  });

  it("accepts an entry with only the required fields", () => {
    expect(schema.safeParse({ title: "x", writer: "a" }).success).toBe(true);
  });

  it.each([
    ["missing required field", { title: "x" }],
    ["text too long", { title: "x".repeat(121), writer: "a" }],
    ["non-integer number", { title: "x", writer: "a", readingTime: 1.5 }],
    ["number below minimum", { title: "x", writer: "a", readingTime: 0 }],
    ["boolean as string", { title: "x", writer: "a", featured: "true" }],
    ["datetime in date mode", { title: "x", writer: "a", eventDate: "2026-12-04T10:00:00Z" }],
    ["option not in the list", { title: "x", writer: "a", format: "audio" }],
    ["empty relation", { title: "x", writer: "" }],
    ["multiple media as string", { title: "x", writer: "a", gallery: "media-1" }],
    ["duplicated multiple media", { title: "x", writer: "a", gallery: ["m", "m"] }],
    ["invalid richText", { title: "x", writer: "a", body: { type: "doc", content: [] } }],
    ["unknown field", { title: "x", writer: "a", extra: 1 }],
    ["entries column", { title: "x", writer: "a", slug: "hola" }],
    ["empty term", { title: "x", writer: "a", season: "" }],
    [
      "too many group items",
      { title: "x", writer: "a", links: [{ url: "a" }, { url: "b" }, { url: "c" }, { url: "d" }] },
    ],
    [
      "group item without a required subfield",
      { title: "x", writer: "a", links: [{ label: "x" }] },
    ],
    [
      "group item with an unknown subfield",
      { title: "x", writer: "a", links: [{ url: "a", x: 1 }] },
    ],
    ["multiple group as an object", { title: "x", writer: "a", links: { url: "a" } }],
  ])("rejects: %s", (_label, input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });

  describe("validation modes", () => {
    it("draft mode skips required fields and keeps other rules", () => {
      const draft = collectionToEntrySchema(posts, { mode: "draft" });
      expect(draft.safeParse({}).success).toBe(true);
      expect(draft.safeParse({ title: "x".repeat(121) }).success).toBe(false);
    });

    it("publish mode is the default", () => {
      expect(schema.safeParse({}).success).toBe(false);
      expect(collectionToEntrySchema(posts, { mode: "publish" }).safeParse({}).success).toBe(false);
    });

    it("draft mode skips required subfields and group minimums, not maximums", () => {
      const s = (mode: "draft" | "publish") =>
        collectionToEntrySchema(
          {
            ...posts,
            fields: [
              {
                name: "items",
                label: "Items",
                type: "group",
                multiple: true,
                min: 1,
                max: 2,
                fields: [{ name: "a", label: "A", type: "text", required: true }],
              },
            ],
          },
          { mode },
        );
      expect(s("draft").safeParse({ items: [{}] }).success).toBe(true);
      expect(s("draft").safeParse({ items: [] }).success).toBe(true);
      expect(s("draft").safeParse({ items: [{}, {}, {}] }).success).toBe(false);
      expect(s("publish").safeParse({ items: [{}] }).success).toBe(false);
      expect(s("publish").safeParse({ items: [] }).success).toBe(false);
    });
  });

  it("validates datetimes with timezone offset", () => {
    const s = collectionToEntrySchema({
      ...posts,
      fields: [{ name: "at", label: "At", type: "date" }],
    });
    expect(s.safeParse({ at: "2026-12-04T10:00:00Z" }).success).toBe(true);
    expect(s.safeParse({ at: "2026-12-04T10:00:00-03:00" }).success).toBe(true);
    expect(s.safeParse({ at: "2026-12-04" }).success).toBe(false);
  });

  it("accepts multiple select", () => {
    const s = collectionToEntrySchema({
      ...posts,
      fields: [
        {
          name: "tags",
          label: "Tags",
          type: "select",
          multiple: true,
          options: [
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ],
        },
      ],
    });
    expect(s.safeParse({ tags: ["a", "b"] }).success).toBe(true);
    expect(s.safeParse({ tags: ["a", "c"] }).success).toBe(false);
  });

  describe("number with decimals", () => {
    const price = (field: Record<string, unknown>) =>
      collectionToEntrySchema({
        ...posts,
        fields: [{ name: "price", label: "Price", type: "number", decimals: 2, ...field }],
      });

    it.each(["199.90", "199.9", "199", "-0.5", "0"])("accepts %s as a string", (value) => {
      expect(price({}).safeParse({ price: value }).success).toBe(true);
    });

    it.each([
      ["a JS number", 199.9],
      ["too many decimals", "199.901"],
      ["not a number", "abc"],
      ["exponent notation", "1e3"],
      ["too many integer digits", "1".repeat(17)],
    ])("rejects %s", (_label, value) => {
      expect(price({}).safeParse({ price: value }).success).toBe(false);
    });

    it("checks min and max exactly", () => {
      const schema = price({ min: 0.1, max: 999.99 });
      expect(schema.safeParse({ price: "0.10" }).success).toBe(true);
      expect(schema.safeParse({ price: "0.09" }).success).toBe(false);
      expect(schema.safeParse({ price: "999.99" }).success).toBe(true);
      expect(schema.safeParse({ price: "1000" }).success).toBe(false);
    });

    it("decimals 0 is an integer", () => {
      const schema = price({ decimals: 0 });
      expect(schema.safeParse({ price: 3 }).success).toBe(true);
      expect(schema.safeParse({ price: 3.5 }).success).toBe(false);
    });
  });

  it("validates a single group as an object", () => {
    const s = collectionToEntrySchema({
      ...posts,
      fields: [
        {
          name: "seo",
          label: "SEO",
          type: "group",
          required: true,
          fields: [{ name: "title", label: "Title", type: "text", maxLength: 60 }],
        },
      ],
    });
    expect(s.safeParse({ seo: { title: "x" } }).success).toBe(true);
    expect(s.safeParse({ seo: {} }).success).toBe(true);
    expect(s.safeParse({}).success).toBe(false);
    expect(s.safeParse({ seo: [{ title: "x" }] }).success).toBe(false);
  });

  it("enforces a multiple group's minimum", () => {
    const s = collectionToEntrySchema({
      ...posts,
      fields: [
        {
          name: "items",
          label: "Items",
          type: "group",
          multiple: true,
          min: 1,
          fields: [{ name: "a", label: "A", type: "text" }],
        },
      ],
    });
    expect(s.safeParse({ items: [] }).success).toBe(false);
    expect(s.safeParse({ items: [{ a: "x" }] }).success).toBe(true);
  });

  it("uses a registry's documentSchema when given", () => {
    const registry = createContentRegistry();
    const strict = collectionToEntrySchema(posts, { document: registry.documentSchema });
    expect(strict.safeParse({ ...validEntry }).success).toBe(false);
    registry.registerNode({ name: "paragraph", group: "block", content: "inline*" });
    expect(strict.safeParse({ ...validEntry }).success).toBe(true);
  });

  it("throws when the collection is invalid", () => {
    expect(() => collectionToEntrySchema({ ...posts, slug: "Bad" })).toThrow();
  });
});

describe("url, email and location values", () => {
  const schema = collectionToEntrySchema(posts, { mode: "draft" });
  const issues = (values: Record<string, unknown>) =>
    schema.safeParse(values).error?.issues.map((issue) => ({
      path: issue.path,
      message: issue.message,
    }));

  it("takes a safe link, as it is", () => {
    for (const website of [
      "https://example.com/a?b=c",
      "http://example.com",
      "mailto:ana@example.com",
      "tel:+34600000000",
      "/contact",
    ]) {
      expect(schema.parse({ website })["website"], website).toBe(website);
    }
  });

  it("refuses a link isSafeHref refuses, or one too long", () => {
    for (const website of [
      "javascript:alert(1)",
      "data:text/html,x",
      "//evil.example",
      " https://example.com",
      `https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
    ]) {
      expect(schema.safeParse({ website }).success, website).toBe(false);
    }
  });

  it("trims an email and refuses one that is not", () => {
    expect(schema.parse({ contact: " Ana@Example.com " })["contact"]).toBe("Ana@Example.com");
    expect(schema.safeParse({ contact: "ana@" }).success).toBe(false);
    expect(schema.safeParse({ contact: `${"a".repeat(250)}@x.es` }).success).toBe(false);
  });

  it("takes a location with both coordinates, and an address only with them", () => {
    expect(schema.parse({ venue: { lat: 40.4168, lng: -3.7038 } })["venue"]).toEqual({
      lat: 40.4168,
      lng: -3.7038,
      address: null,
    });
    expect(
      schema.parse({ venue: { lat: 0, lng: 0, address: " Puerta del Sol " } })["venue"],
    ).toEqual({
      lat: 0,
      lng: 0,
      address: "Puerta del Sol",
    });
    const incomplete = [{ path: ["venue"], message: "Give both the latitude and the longitude" }];
    expect(issues({ venue: { lat: null, lng: null, address: "Sol" } })).toEqual(incomplete);
    expect(issues({ venue: { lat: 40, lng: null } })).toEqual(incomplete);
    // As `withoutNulls` leaves it: the empty coordinates gone.
    expect(issues({ venue: { address: "Sol" } })).toEqual(incomplete);
    expect(schema.safeParse({ venue: { lat: 91, lng: 0 } }).success).toBe(false);
    expect(schema.safeParse({ venue: { lat: 0, lng: -181 } }).success).toBe(false);
    expect(schema.safeParse({ venue: { lat: 0, lng: 0, zoom: 3 } }).success).toBe(false);
  });

  it("are allowed in a group", () => {
    const result = CollectionSchema.safeParse({
      ...posts,
      fields: [
        {
          name: "branch",
          label: "Branch",
          type: "group",
          fields: [
            { name: "site", label: "Site", type: "url" },
            { name: "mail", label: "Mail", type: "email" },
            { name: "place", label: "Place", type: "location" },
          ],
        },
      ],
    });
    expect(result.error?.issues).toBeUndefined();
  });
});

describe("admin hints", () => {
  const collection = (fields: unknown[]) =>
    CollectionSchema.safeParse({
      slug: "notes",
      labels: { singular: "Note", plural: "Notes" },
      fields,
    });

  it("are optional, and the main column is the default", () => {
    const parsed = collection([{ name: "title", label: "Title", type: "text" }]);
    expect(parsed.success).toBe(true);
    const field = parsed.data?.fields[0];
    expect(field?.admin).toBeUndefined();
    expect(field !== undefined && fieldPlacement(field)).toBe("main");
  });

  it("place a top-level field in the sidebar, and make text multiline", () => {
    const parsed = collection([
      { name: "cover", label: "Cover", type: "media", admin: { placement: "sidebar" } },
      { name: "summary", label: "Summary", type: "text", admin: { multiline: true } },
    ]);
    expect(parsed.success).toBe(true);
    const [cover, summary] = parsed.data?.fields ?? [];
    expect(cover !== undefined && fieldPlacement(cover)).toBe("sidebar");
    expect(summary !== undefined && isMultiline(summary)).toBe(true);
    expect(cover !== undefined && isMultiline(cover)).toBe(false);
  });

  it("allow multiline only on text, and nothing unknown", () => {
    expect(
      collection([{ name: "n", label: "N", type: "number", admin: { multiline: true } }]).success,
    ).toBe(false);
    expect(
      collection([{ name: "t", label: "T", type: "text", admin: { width: "half" } }]).success,
    ).toBe(false);
    expect(
      collection([{ name: "t", label: "T", type: "text", admin: { placement: "footer" } }]).success,
    ).toBe(false);
  });

  it("place only top-level fields: a subfield goes with its group", () => {
    const group = (admin: unknown) =>
      collection([
        {
          name: "seo",
          label: "SEO",
          type: "group",
          admin: { placement: "sidebar" },
          fields: [{ name: "description", label: "Description", type: "text", admin }],
        },
      ]);
    expect(group({ multiline: true }).success).toBe(true);
    const placed = group({ placement: "sidebar" });
    expect(placed.success).toBe(false);
    expect(placed.error?.issues[0]?.path).toEqual(["fields", 0, "fields", 0, "admin", "placement"]);
  });
});

describe("collection archives", () => {
  const products = {
    slug: "products",
    labels: { singular: "Product", plural: "Products" },
    fields: [{ name: "title", label: "Title", type: "text" }],
  };

  it("is off by default and at /<collection> when on", () => {
    expect(archivePathOf(CollectionSchema.parse(products))).toBeNull();
    expect(archivePathOf(CollectionSchema.parse({ ...products, archive: true }))).toBe("/products");
  });

  it.each([
    ["the site's index", { ...products, index: true, archive: true }],
    ["a collection without routing", { ...products, routing: false, archive: true }],
    ["a reserved path", { ...products, slug: "media", archive: true }],
  ])("is refused for %s", (_label, input) => {
    const result = CollectionSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["archive"]]);
  });
});

describe("internal fields (ADR 0043)", () => {
  const base = {
    slug: "notes",
    labels: { singular: "Note", plural: "Notes" },
    fields: [
      { name: "title", label: "Title", type: "text", required: true },
      { name: "secret", label: "Secret", type: "text", public: false },
      { name: "level", label: "Level", type: "select", options: [{ value: "a", label: "A" }] },
    ],
  } satisfies CollectionInput;
  const issues = (input: unknown) =>
    CollectionSchema.safeParse(input).error?.issues.map(({ path, message }) => ({
      path: path.join("."),
      message,
    })) ?? [];

  it("keeps a definition without public as it was: missing means public", () => {
    const parsed = CollectionSchema.parse(base);
    expect(parsed.fields[0]).not.toHaveProperty("public");
    expect(parsed.fields[1]).toMatchObject({ public: false });
    expect(parsed.fields.filter(isPublicField).map((f) => f.name)).toEqual(["title", "level"]);
  });

  it("refuses an internal field that is filterable, and public on a subfield", () => {
    expect(
      issues({
        ...base,
        fields: [
          base.fields[0],
          { ...base.fields[2], public: false, filterable: true },
          {
            name: "links",
            label: "Links",
            type: "group",
            fields: [{ name: "url", label: "URL", type: "text", public: false }],
          },
        ],
      }),
    ).toEqual([
      {
        path: "fields.1.filterable",
        message: expect.stringMatching(/^An internal field cannot be filterable/),
      },
      {
        path: "fields.2.fields.0.public",
        message: expect.stringMatching(/^public only applies to top-level fields/),
      },
    ]);
  });

  it("refuses an internal slug source, named or the first required text field", () => {
    const internalTitle = { ...base.fields[0], public: false };
    expect(issues({ ...base, fields: [internalTitle, base.fields[1]] })).toEqual([
      { path: "fields.0.public", message: expect.stringMatching(/cannot be internal$/) },
    ]);
    expect(
      issues({
        ...base,
        slugSource: "secret",
        fields: [base.fields[0], { ...base.fields[1], public: false }],
      }),
    ).toEqual([{ path: "fields.1.public", message: expect.stringMatching(/cannot be internal$/) }]);
  });

  it("leaves internal values out with withoutInternal, and the same object when none is", () => {
    const parsed = CollectionSchema.parse(base);
    const values = { title: "A", secret: "x", level: "a" };
    expect(withoutInternal(parsed.fields, values)).toEqual({ title: "A", level: "a" });
    const open = parsed.fields.filter(isPublicField);
    expect(withoutInternal(open, values)).toBe(values);
  });
});

describe("field roles (ADR 0046)", () => {
  const base = {
    slug: "products",
    labels: { singular: "Product", plural: "Products" },
    fields: [
      { name: "title", label: "Title", type: "text", required: true },
      { name: "blurb", label: "Blurb", type: "text" },
      { name: "photo", label: "Photo", type: "media" },
      { name: "notes", label: "Notes", type: "text", public: false },
      { name: "excerpt", label: "Excerpt", type: "text" },
      { name: "featuredImage", label: "Image", type: "media" },
    ],
  };

  it("uses the declared fields, else excerpt and featuredImage by convention", () => {
    const declared = CollectionSchema.parse({
      ...base,
      fieldRoles: { summary: "blurb", image: "photo" },
    });
    expect(fieldRolesOf(declared)).toMatchObject({
      summary: { name: "blurb" },
      image: { name: "photo" },
    });
    expect(fieldRolesOf(CollectionSchema.parse(base))).toMatchObject({
      summary: { name: SUMMARY_FIELD },
      image: { name: IMAGE_FIELD },
    });
  });

  it("ignores a conventional field of another type, or internal", () => {
    const parsed = CollectionSchema.parse({
      ...base,
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "excerpt", label: "Excerpt", type: "text", public: false },
        { name: "featuredImage", label: "Image", type: "text" },
      ],
    });
    expect(fieldRolesOf(parsed)).toEqual({ summary: null, image: null });
  });

  it("refuses a role on a missing, internal or mistyped field", () => {
    const issues = (fieldRoles: Record<string, string>) =>
      CollectionSchema.safeParse({ ...base, fieldRoles }).error?.issues.map((i) => ({
        path: i.path,
        message: i.message,
      }));
    expect(issues({ summary: "nothing" })).toEqual([
      {
        path: ["fieldRoles", "summary"],
        message: 'The summary is a top-level field of the collection: "nothing" is not one',
      },
    ]);
    expect(issues({ summary: "notes" })).toEqual([
      {
        path: ["fieldRoles", "summary"],
        message: 'The summary is shown on the site: "notes" is internal',
      },
    ]);
    expect(issues({ image: "blurb" })).toEqual([
      { path: ["fieldRoles", "image"], message: 'The image is a media field: "blurb" is text' },
    ]);
  });
});
