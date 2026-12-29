import type { CmsConfigInput, ContentDocument } from "@coreleaf/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  DefinitionError,
  defineCollection,
  defineConfig,
  defineSingleton,
  defineTaxonomy,
} from "./define.ts";
import type { DraftEntryValues, EntryValues, PublishedEntryValues } from "./values.ts";

const products = defineCollection({
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "body", label: "Body", type: "richText" },
    { name: "stock", label: "Stock", type: "number", integer: true },
    { name: "price", label: "Price", type: "number", decimals: 2, required: true },
    { name: "featured", label: "Featured", type: "boolean" },
    { name: "launch", label: "Launch", type: "date", mode: "date" },
    {
      name: "color",
      label: "Color",
      type: "select",
      options: [
        { value: "red", label: "Red" },
        { value: "blue", label: "Blue" },
      ],
    },
    {
      name: "sizes",
      label: "Sizes",
      type: "select",
      multiple: true,
      options: [
        { value: "s", label: "S" },
        { value: "m", label: "M" },
      ],
    },
    { name: "cover", label: "Cover", type: "media" },
    { name: "gallery", label: "Gallery", type: "media", multiple: true },
    { name: "related", label: "Related", type: "relation", to: "products", multiple: true },
    { name: "brand", label: "Brand", type: "term", taxonomy: "brands" },
    {
      name: "seo",
      label: "SEO",
      type: "group",
      fields: [{ name: "title", label: "Title", type: "text", required: true }],
    },
    {
      name: "variants",
      label: "Variants",
      type: "group",
      multiple: true,
      fields: [
        { name: "sku", label: "SKU", type: "text", required: true },
        { name: "image", label: "Image", type: "media" },
      ],
    },
  ],
});

describe("defineCollection", () => {
  it("returns the definition as written, with its literal types", () => {
    expect(products.slug).toBe("products");
    expectTypeOf(products.slug).toEqualTypeOf<"products">();
    expectTypeOf(products.fields[0].name).toEqualTypeOf<"title">();
  });

  it("validates with the collection contract and names the problem", () => {
    const bad = () =>
      defineCollection({
        slug: "Bad Slug",
        labels: { singular: "A", plural: "B" },
        fields: [],
      });
    expect(bad).toThrow(DefinitionError);
    expect(bad).toThrow(/Invalid collection "Bad Slug"/);
    expect(() =>
      defineCollection({
        slug: "notes",
        labels: { singular: "A", plural: "B" },
        fields: [{ name: "title", label: "A", type: "text" }],
        routing: { pattern: "/:path" },
      }),
    ).toThrow(/hierarchical/);
  });
});

describe("entry value types", () => {
  type Draft = DraftEntryValues<typeof products>;
  type Published = PublishedEntryValues<typeof products>;

  it("infers every field type", () => {
    expectTypeOf<Draft>().toEqualTypeOf<{
      title?: string;
      body?: ContentDocument;
      stock?: number;
      price?: string;
      featured?: boolean;
      launch?: string;
      color?: "red" | "blue";
      sizes?: ("s" | "m")[];
      cover?: string;
      gallery?: string[];
      related?: string[];
      brand?: string;
      seo?: { title?: string };
      variants?: { sku?: string; image?: string }[];
    }>();
    expectTypeOf<EntryValues<typeof products>>().toEqualTypeOf<Draft>();
  });

  it("makes required fields present once published", () => {
    expectTypeOf<Published["title"]>().toEqualTypeOf<string>();
    expectTypeOf<Published["price"]>().toEqualTypeOf<string>();
    expectTypeOf<Published>().toHaveProperty("seo");
    expectTypeOf<NonNullable<Published["variants"]>[number]>().toEqualTypeOf<{
      sku: string;
      image?: string;
    }>();
    // @ts-expect-error: a required field cannot be missing once published.
    const missing: Published = { price: "1.00" };
    void missing;
    // @ts-expect-error: not an option of the select.
    const wrong: Draft = { color: "green" };
    void wrong;
  });
});

describe("defineSingleton, defineTaxonomy and defineConfig", () => {
  it("validate their definitions", () => {
    const site = defineSingleton({
      slug: "site",
      label: "Site",
      fields: [{ name: "tagline", label: "Tagline", type: "text" }],
    });
    expectTypeOf<DraftEntryValues<typeof site>>().toEqualTypeOf<{ tagline?: string }>();
    const brands = defineTaxonomy({
      slug: "brands",
      labels: { singular: "Brand", plural: "Brands" },
    });
    expect(
      defineConfig({ collections: [products], singletons: [site], taxonomies: [brands] }),
    ).toEqual({
      collections: [products],
      singletons: [site],
      taxonomies: [brands],
    });
    expect(() => defineSingleton({ slug: "x", label: "", fields: [] })).toThrow(
      /Invalid singleton "x"/,
    );
    // @ts-expect-error `posts.routing` is retired: the permalink is a setting of the posts plugin.
    expect(() => defineConfig({ posts: { routing: { pattern: "/:lang/:slug" } } })).toThrow(
      /plugin\.@coreleaf\/plugin-posts\.permalink/,
    );
    // A plugin's setting is typed as any value: the boot checks it (ADR 0039).
    expect(
      defineConfig({ settings: { "plugin.@coreleaf/plugin-posts.permalink": "/blog/:slug" } })
        .settings,
    ).toEqual({ "plugin.@coreleaf/plugin-posts.permalink": "/blog/:slug" });
  });

  it("types the settings of cms.config.ts from the built-in settings", () => {
    const config = defineConfig({
      settings: { siteName: "Shop", defaultLocale: "es", enabledLocales: ["es", "en"] },
    });
    expect(config.settings.siteName).toBe("Shop");
    expectTypeOf<NonNullable<CmsConfigInput["settings"]>>().toHaveProperty("siteName");
    expectTypeOf<NonNullable<CmsConfigInput["settings"]>["enabledLocales"]>().toEqualTypeOf<
      string[] | undefined
    >();
    // @ts-expect-error: a value of the wrong type
    defineConfig({ settings: { siteName: 3 } });
    // @ts-expect-error: an unknown setting on its own
    defineConfig({ settings: { siteNam: "Shop" } });
    // @ts-expect-error: an unknown setting next to a known one
    defineConfig({ settings: { siteName: "Shop", siteNam: "Shop" } });
  });
});
