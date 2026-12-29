import { describe, expect, it } from "vitest";
import { BlockSchema, blockNodeDefinition, blockType, PluginNamespaceSchema } from "./block.ts";
import { collectionToEntrySchema } from "./collection.ts";
import { createBaseContentRegistry } from "./content.ts";
import type { ContentDocument } from "./document.ts";
import { issuesFromZod } from "./issues.ts";
import { PluginManifestSchema } from "./manifest.ts";

const HERO = BlockSchema.parse({
  label: { label: "Hero", translations: { es: "Portada" } },
  attrs: [
    { name: "heading", label: "Heading", type: "text", required: true, maxLength: 120 },
    { name: "link", label: "Link", type: "url" },
    { name: "image", label: "Image", type: "media", accept: ["image/*"] },
    {
      name: "tone",
      label: "Tone",
      type: "select",
      options: [
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ],
    },
    {
      name: "items",
      label: "Items",
      type: "group",
      multiple: true,
      min: 2,
      max: 3,
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "icon", label: "Icon", type: "media" },
      ],
    },
  ],
  attrLabels: { heading: { es: "Título" }, "items.title": { es: "Título" } },
});

function registry() {
  const content = createBaseContentRegistry();
  content.registerNode(blockNodeDefinition("acme-sections", "hero", HERO));
  return content;
}

const doc = (attrs: Record<string, unknown>): ContentDocument => ({
  type: "doc",
  version: 1,
  content: [{ type: "acme-sections/hero", attrs }],
});

const issues = (schema: { safeParse: (value: unknown) => { error?: unknown } }, value: unknown) => {
  const error = schema.safeParse(value).error;
  return error === undefined
    ? []
    : issuesFromZod(error as never, value).map(({ path, code }) => [path.join("."), code]);
};

describe("blocks", () => {
  it("names a block's type by its plugin's namespace", () => {
    expect(blockType("acme-forms", "hero")).toBe("acme-forms/hero");
    expect(PluginNamespaceSchema.safeParse("acme-forms").success).toBe(true);
    for (const bad of ["Acme", "acme_forms", "@acme/forms", "-acme", "acme--forms", ""]) {
      expect(PluginNamespaceSchema.safeParse(bad).success).toBe(false);
    }
  });

  it.each([
    ["a relation", { name: "a", label: "A", type: "relation", to: "posts" }],
    ["a term", { name: "a", label: "A", type: "term", taxonomy: "tags" }],
    ["rich text", { name: "a", label: "A", type: "richText" }],
    ["a date", { name: "a", label: "A", type: "date" }],
    ["a filterable attr", { name: "a", label: "A", type: "text", filterable: true }],
    ["a renamed attr", { name: "a", label: "A", type: "text", renamedFrom: "b" }],
    ["an internal attr", { name: "a", label: "A", type: "text", public: false }],
    ["a placement", { name: "a", label: "A", type: "text", admin: { placement: "sidebar" } }],
    ["several images", { name: "a", label: "A", type: "media", multiple: true }],
    [
      "media that is not an image",
      { name: "a", label: "A", type: "media", accept: ["application/pdf"] },
    ],
    [
      "a group in a group",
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
      "min without multiple",
      {
        name: "a",
        label: "A",
        type: "group",
        min: 1,
        fields: [{ name: "b", label: "B", type: "text" }],
      },
    ],
  ])("refuses %s", (_label, attr) => {
    expect(BlockSchema.safeParse({ label: { label: "X" }, attrs: [attr] }).success).toBe(false);
  });

  it("refuses an attr listed twice and a label for an attr it does not have", () => {
    const twice = { name: "a", label: "A", type: "text" };
    expect(issues(BlockSchema, { label: { label: "X" }, attrs: [twice, twice] })).toEqual([
      ["attrs.1.name", "custom"],
    ]);
    expect(
      issues(BlockSchema, { label: { label: "X" }, attrLabels: { nope: { es: "No" } } }),
    ).toEqual([["attrLabels.nope", "custom"]]);
  });

  it("validates attrs on save: every attr optional, links through isSafeHref, no unknown attr", () => {
    const content = registry();
    expect(content.documentSchema.safeParse(doc({})).success).toBe(true);
    expect(issues(content.documentSchema, doc({ link: "javascript:alert(1)" }))).toEqual([
      ["content.0.attrs.link", "url_invalid"],
    ]);
    expect(issues(content.documentSchema, doc({ heading: "x".repeat(121) }))).toEqual([
      ["content.0.attrs.heading", "too_big"],
    ]);
    expect(issues(content.documentSchema, doc({ tone: "neon" }))).toEqual([
      ["content.0.attrs.tone", "invalid_value"],
    ]);
    expect(issues(content.documentSchema, doc({ extra: 1 }))[0]?.[0]).toBe("content.0.attrs");
    expect(issues(content.documentSchema, doc({ image: "m1" }))[0]?.[0]).toBe(
      "content.0.attrs.image",
    );
    expect(issues(content.documentSchema, doc({ items: [{}, {}, {}, {}] }))).toEqual([
      ["content.0.attrs.items", "too_big"],
    ]);
  });

  it("asks at publish for required attrs, a group's min and the images' alt text", () => {
    const content = registry();
    const draft = doc({
      image: { media: "m1", alt: null },
      items: [{ icon: { media: "m2", alt: null } }],
    });
    expect(content.documentSchema.safeParse(draft).success).toBe(true);
    expect(issues(content.publishDocumentSchema, draft)).toEqual([
      ["content.0.attrs.heading", "required"],
      ["content.0.attrs.image.alt", "alt_required"],
      ["content.0.attrs.items.0.title", "required"],
      ["content.0.attrs.items.0.icon.alt", "alt_required"],
      ["content.0.attrs.items", "too_small"],
    ]);
    const ready = doc({
      heading: "Hello",
      image: { media: "m1", alt: "" },
      items: [{ title: "One" }, { title: "Two", icon: { media: "m2", alt: "A star" } }],
    });
    expect(issues(content.publishDocumentSchema, ready)).toEqual([]);
    expect(content.mediaReferences(ready)).toEqual([
      { id: "m1", path: ["content", 0, "attrs", "image", "media"] },
      { id: "m2", path: ["content", 0, "attrs", "items", 1, "icon", "media"] },
    ]);
  });

  it("holds a place as a location attr: both coordinates, in range, required at publish", () => {
    const MAP = BlockSchema.parse({
      label: { label: "Map" },
      attrs: [{ name: "place", label: "Place", type: "location", required: true }],
    });
    const content = createBaseContentRegistry();
    content.registerNode(blockNodeDefinition("acme-maps", "map", MAP));
    const map = (attrs: Record<string, unknown>): ContentDocument => ({
      type: "doc",
      version: 1,
      content: [{ type: "acme-maps/map", attrs }],
    });
    const place = { lat: 19.4326, lng: -99.1332, address: "Zócalo, CDMX" };
    expect(issues(content.publishDocumentSchema, map({ place }))).toEqual([]);
    expect(issues(content.publishDocumentSchema, map({ place: { lat: 1, lng: 2 } }))).toEqual([]);
    expect(issues(content.documentSchema, map({}))).toEqual([]);
    expect(issues(content.publishDocumentSchema, map({}))).toEqual([
      ["content.0.attrs.place", "required"],
    ]);
    expect(issues(content.documentSchema, map({ place: { lat: 19.4 } }))[0]?.[0]).toBe(
      "content.0.attrs.place",
    );
    expect(issues(content.documentSchema, map({ place: { lat: 91, lng: 0 } }))[0]?.[0]).toBe(
      "content.0.attrs.place.lat",
    );
    // An unknown key is refused, named on the attrs as any unknown key is.
    expect(issues(content.documentSchema, map({ place: { ...place, extra: true } }))).not.toEqual(
      [],
    );
  });

  it("is checked at publish by a collection's rich text, with the image node's rule kept", () => {
    const content = registry();
    const schema = collectionToEntrySchema(
      {
        slug: "pages",
        labels: { singular: "Page", plural: "Pages" },
        fields: [{ name: "body", label: "Body", type: "richText" }],
      },
      { document: content.documentSchema, publishDocument: content.publishDocumentSchema },
    );
    const body: ContentDocument = {
      type: "doc",
      version: 1,
      content: [
        { type: "image", attrs: { media: "m1", alt: null } },
        { type: "acme-sections/hero", attrs: {} },
      ],
    };
    expect(issues(schema, { body })).toEqual([
      ["body.content.0.attrs.alt", "alt_required"],
      ["body.content.1.attrs.heading", "required"],
    ]);
  });

  it("is unknown once unregistered", () => {
    const content = registry();
    content.unregisterNode("acme-sections/hero");
    expect(issues(content.documentSchema, doc({}))[0]?.[1]).toBe("unknown_node");
  });
});

describe("blocks in plugin.json", () => {
  const plugin = {
    name: "@acme/sections",
    version: "1.0.0",
    engines: { cms: ">=0.1.0" },
    entry: "./dist/index.js",
    label: { label: "Sections" },
  };

  it("accepts blocks with their namespace, and assets used by them", () => {
    const parsed = PluginManifestSchema.parse({
      ...plugin,
      namespace: "acme-sections",
      blocks: { hero: { label: { label: "Hero" } } },
      assets: [{ path: "./dist/hero.css", uses: { blocks: ["hero"] } }],
    });
    expect(parsed.blocks["hero"]?.attrs).toEqual([]);
  });

  it.each([
    ["blocks without a namespace", { blocks: { hero: { label: { label: "Hero" } } } }, "namespace"],
    [
      "a block name that is not camelCase",
      { namespace: "acme", blocks: { "my-hero": { label: { label: "Hero" } } } },
      "blocks.my-hero",
    ],
    [
      "an asset for a block it does not have",
      { namespace: "acme", assets: [{ path: "./dist/x.css", uses: { blocks: ["hero"] } }] },
      "assets.0.uses.blocks.0",
    ],
    [
      "an asset listed twice",
      {
        namespace: "acme",
        assets: [
          { path: "./dist/x.css", uses: { islands: ["acme-x"] } },
          { path: "./dist/x.css", uses: { islands: ["acme-x"] } },
        ],
      },
      "assets.1.path",
    ],
    ["a file that says nothing uses it", { assets: [{ path: "./dist/x.css" }] }, "assets.0.uses"],
    [
      "an island not named after its namespace",
      { namespace: "acme", assets: [{ path: "./dist/x.js", uses: { islands: ["counter"] } }] },
      "assets.0.uses.islands.0",
    ],
  ])("refuses %s, naming the field", (_label, extra, path) => {
    const result = PluginManifestSchema.safeParse({ ...plugin, ...extra });
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toContain(path);
  });
});
