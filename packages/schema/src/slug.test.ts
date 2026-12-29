import { describe, expect, it } from "vitest";
import { CollectionSchema, resolveSlugSource } from "./collection.ts";
import {
  canonicalLocale,
  EntrySlugSchema,
  LocaleSchema,
  MAX_ENTRY_SLUG_LENGTH,
  slugify,
} from "./entry.ts";

describe("slugify", () => {
  it.each([
    ["Hello World", "hello-world"],
    ["Canción de cuna", "cancion-de-cuna"],
    ["Ñandú über Straße", "nandu-uber-strasse"],
    ["  --Already--slugged--  ", "already-slugged"],
    ["Œuvre & Ærø Łódź", "oeuvre-aero-lodz"],
    ["C'est l'été!", "c-est-l-ete"],
    ["2026: año nuevo", "2026-ano-nuevo"],
    ["🎉🎉", ""],
  ])("turns %j into %j", (text, slug) => {
    expect(slugify(text)).toBe(slug);
  });

  it("cuts at the maximum length without a trailing hyphen", () => {
    const slug = slugify(`${"a".repeat(MAX_ENTRY_SLUG_LENGTH - 1)} b`);
    expect(slug).toBe("a".repeat(MAX_ENTRY_SLUG_LENGTH - 1));
  });

  it("produces valid slugs", () => {
    expect(EntrySlugSchema.safeParse(slugify("Título con acentos")).success).toBe(true);
  });
});

describe("EntrySlugSchema", () => {
  it.each(["Hello", "a--b", "-a", "a_b", "á", "a".repeat(MAX_ENTRY_SLUG_LENGTH + 1)])(
    "rejects %j",
    (slug) => {
      expect(EntrySlugSchema.safeParse(slug).success).toBe(false);
    },
  );
});

describe("locales", () => {
  it.each([
    ["es", "es"],
    ["es-mx", "es-MX"],
    ["EN-us", "en-US"],
    ["zh-hant-tw", "zh-Hant-TW"],
  ])("normalizes %j to %j", (tag, canonical) => {
    expect(canonicalLocale(tag)).toBe(canonical);
    expect(LocaleSchema.parse(tag)).toBe(canonical);
  });

  it("rejects invalid tags", () => {
    expect(canonicalLocale("not a locale")).toBeNull();
    expect(LocaleSchema.safeParse("x").success).toBe(false);
  });
});

describe("slug source", () => {
  const base = { slug: "posts", labels: { singular: "Post", plural: "Posts" } };

  it("uses slugSource when declared", () => {
    const collection = CollectionSchema.parse({
      ...base,
      slugSource: "headline",
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "headline", label: "Headline", type: "text" },
      ],
    });
    expect(resolveSlugSource(collection)).toBe("headline");
  });

  it("falls back to the first required text field, or none", () => {
    const fields = [
      { name: "summary", label: "Summary", type: "text" },
      { name: "title", label: "Title", type: "text", required: true },
    ];
    expect(resolveSlugSource(CollectionSchema.parse({ ...base, fields }))).toBe("title");
    expect(resolveSlugSource(CollectionSchema.parse({ ...base, fields: [] }))).toBeNull();
  });

  it("must name a text field", () => {
    const result = CollectionSchema.safeParse({
      ...base,
      slugSource: "body",
      fields: [{ name: "body", label: "Body", type: "richText" }],
    });
    expect(result.error?.issues[0]?.path).toEqual(["slugSource"]);
  });
});
