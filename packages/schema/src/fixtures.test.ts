import { describe, expect, it } from "vitest";
import { blogPost } from "./__fixtures__/blog-post.ts";
import { pages, posts, products, storeInfo, taxonomies } from "./__fixtures__/collections.ts";
import { eventHotels } from "./__fixtures__/event-hotels.ts";
import { landingHome } from "./__fixtures__/landing-home.ts";
import { createFixtureRegistry } from "./__fixtures__/registry.ts";
import { shopContact } from "./__fixtures__/shop-contact.ts";
import { knitJacket, linenBlouse } from "./__fixtures__/shop-products.ts";
import { syntheticRichText } from "./__fixtures__/synthetic-rich-text.ts";
import { type CollectionInput, CollectionSchema, collectionToEntrySchema } from "./collection.ts";
import { singletonToSchema } from "./singleton.ts";
import { TaxonomySchema } from "./taxonomy.ts";

/** Phase 1, task 0: real pages expressed with the phase 0 contracts. */

const registry = createFixtureRegistry();
const entrySchema = (collection: CollectionInput) =>
  collectionToEntrySchema(collection, { document: registry.documentSchema });

describe("fixture collections", () => {
  it.each([
    ["pages", pages],
    ["posts", posts],
    ["products", products],
  ])("%s is a valid collection", (_name, collection) => {
    expect(CollectionSchema.safeParse(collection).error?.issues).toBeUndefined();
  });
});

describe("fixture taxonomies and singletons", () => {
  it.each(taxonomies.map((t) => [t.slug, t] as const))("%s is a valid taxonomy", (_slug, t) => {
    expect(TaxonomySchema.safeParse(t).error?.issues).toBeUndefined();
  });

  it("every taxonomy a collection or term field uses is defined", () => {
    const defined = new Set(taxonomies.map((t) => t.slug));
    const used = [
      ...posts.supports.taxonomies,
      ...products.supports.taxonomies,
      "sizes", // products.variants.size
    ];
    expect(used.filter((slug) => !defined.has(slug))).toEqual([]);
  });

  it("The shop's information is a valid singleton", () => {
    const data = {
      address: "Calle de Ejemplo 1, Ciudad de Ejemplo",
      openingHours: "Todos los días de 11:00 a 20:00",
      email: "hola@example.com",
      freeShippingFrom: "1500.00",
    };
    expect(singletonToSchema(storeInfo).safeParse(data).error?.issues).toBeUndefined();
  });
});

describe("real pages", () => {
  it.each([
    ["Agency home (landing with sections)", pages, landingHome],
    ["Shop contact (form and map)", pages, shopContact],
    ["Festival hotels (Gutenberg layout)", pages, eventHotels],
    ["Synthetic rich text", pages, syntheticRichText],
    ["Blog post (long rich text)", posts, blogPost],
    ["Shop's simple product", products, knitJacket],
    ["Shop's variable product", products, linenBlouse],
  ])("%s validates", (_name, collection, entry) => {
    expect(entrySchema(collection).safeParse(entry).error?.issues).toBeUndefined();
  });
});

describe("content rules caught on real structures", () => {
  const body = (content: unknown[]) => ({ type: "doc", version: 1, content });
  const validate = (content: unknown[]) => registry.documentSchema.safeParse(body(content)).success;

  it("a hero needs at least one slide", () => {
    expect(validate([{ type: "hero", content: [] }])).toBe(false);
  });

  it("a card section starts with its heading", () => {
    const card = { type: "card", attrs: { image: "m", alt: "" } };
    expect(validate([{ type: "cards", attrs: { layout: "grid" }, content: [card] }])).toBe(false);
  });

  it("a code block does not accept marks", () => {
    const code = {
      type: "codeBlock",
      content: [{ type: "text", text: "x", marks: [{ type: "bold" }] }],
    };
    expect(validate([code])).toBe(false);
  });

  it("a button is not a block on its own", () => {
    expect(validate([{ type: "button", attrs: { href: "/" }, content: [] }])).toBe(false);
  });

  it("an exact price is not a JS number", () => {
    expect(entrySchema(products).safeParse({ ...knitJacket, price: 25 }).success).toBe(false);
  });

  it("a variant needs its size term", () => {
    const variants = [{ price: "40.00" }];
    expect(entrySchema(products).safeParse({ ...linenBlouse, variants }).success).toBe(false);
  });
});
