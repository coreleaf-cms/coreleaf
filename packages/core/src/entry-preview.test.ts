import {
  CollectionSchema,
  DOCUMENT_VERSION,
  type PublicMedia,
  SUMMARY_MAX_LENGTH,
} from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { entryPreview, entrySeo } from "./entry-preview.ts";

const collection = (extra: Record<string, unknown> = {}) =>
  CollectionSchema.parse({
    slug: "notes",
    labels: { singular: "Note", plural: "Notes" },
    fields: [
      { name: "title", label: "Title", type: "text", required: true },
      { name: "excerpt", label: "Excerpt", type: "text" },
      { name: "secret", label: "Secret", type: "richText", public: false },
      { name: "body", label: "Body", type: "richText" },
      { name: "featuredImage", label: "Image", type: "media" },
      { name: "photo", label: "Photo", type: "media" },
    ],
    ...extra,
  });

const paragraph = (text: string) => ({
  type: "doc",
  version: DOCUMENT_VERSION,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const image = { id: "m1", url: "/media/m1.jpg" } as unknown as PublicMedia;
const media = (id: string) => (id === "m1" ? image : undefined);

describe("entryPreview (ADR 0046)", () => {
  it("gives the summary field whole, and the image field's media", () => {
    const excerpt = "A whole excerpt,   kept as written. ".repeat(30);
    expect(
      entryPreview(collection(), { excerpt, body: paragraph("Body"), featuredImage: "m1" }, media),
    ).toEqual({ summary: excerpt, summarySource: "field", image });
  });

  it("derives the summary from the first public rich text, cut at a word", () => {
    const words = "word ".repeat(200);
    const preview = entryPreview(
      collection(),
      { excerpt: "  ", secret: paragraph("hidden"), body: paragraph(words) },
      media,
    );
    expect(preview.summarySource).toBe("derived");
    expect(preview.summary?.endsWith("word…")).toBe(true);
    expect([...(preview.summary ?? "")].length).toBeLessThanOrEqual(SUMMARY_MAX_LENGTH + 1);
    expect(preview.summary).not.toContain("hidden");
  });

  it("follows the declared field roles", () => {
    const declared = collection({ fieldRoles: { image: "photo" } });
    expect(entryPreview(declared, { featuredImage: "m1" }, media).image).toBeNull();
    expect(entryPreview(declared, { photo: "m1" }, media).image).toBe(image);
  });

  it("gives nothing without a summary, a text or a found image", () => {
    expect(entryPreview(collection(), { featuredImage: "gone" }, media)).toEqual({
      summary: null,
      summarySource: null,
      image: null,
    });
    expect(entryPreview(undefined, {}, media)).toEqual({
      summary: null,
      summarySource: null,
      image: null,
    });
  });
});

describe("entrySeo (ADR 0048)", () => {
  const seo = (group: Record<string, unknown>) =>
    CollectionSchema.parse({
      slug: "products",
      labels: { singular: "Product", plural: "Products" },
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        {
          name: "seo",
          label: "SEO",
          type: "group",
          fields: [
            { name: "title", label: "Title", type: "text" },
            { name: "description", label: "Description", type: "text" },
            { name: "image", label: "Image", type: "media" },
          ],
          ...group,
        },
      ],
    });

  it("resolves the group of any collection with its shape", () => {
    expect(
      entrySeo(seo({}), { seo: { title: "Shirt", description: " ", image: "m1" } }, media),
    ).toEqual({ title: "Shirt", description: null, image });
    expect(entrySeo(seo({}), {}, media)).toEqual({ title: null, description: null, image: null });
  });

  it("gives nothing for an internal group, or one of another shape", () => {
    expect(entrySeo(seo({ public: false }), { seo: { title: "Shirt" } }, media)).toBeNull();
    expect(entrySeo(collection(), { seo: { title: "Shirt" } }, media)).toBeNull();
    const other = CollectionSchema.parse({
      slug: "x",
      labels: { singular: "X", plural: "X" },
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        {
          name: "seo",
          label: "SEO",
          type: "group",
          fields: [{ name: "title", label: "T", type: "text" }],
        },
      ],
    });
    expect(entrySeo(other, { seo: { title: "Shirt" } }, media)).toBeNull();
  });
});
