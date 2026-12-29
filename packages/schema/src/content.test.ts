import { describe, expect, it } from "vitest";
import { z } from "zod";
import { collectionToEntrySchema } from "./collection.ts";
import { createBaseContentRegistry } from "./content.ts";
import { issuesFromZod } from "./issues.ts";
import { MEDIA_ID } from "./registry.ts";

const registry = createBaseContentRegistry();
const doc = (...content: unknown[]) => ({ type: "doc", version: 1, content });
const text = (value: string, ...marks: unknown[]) => ({
  type: "text",
  text: value,
  ...(marks.length > 0 && { marks }),
});
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
const link = (href: string) => ({ type: "link", attrs: { href } });
const image = (attrs: Record<string, unknown>) => ({ type: "image", attrs });

describe("base content registry", () => {
  it("has the base nodes and marks, and no others", () => {
    expect(registry.nodeTypes().sort()).toEqual(
      [
        "text",
        "paragraph",
        "heading",
        "bulletList",
        "orderedList",
        "listItem",
        "blockquote",
        "codeBlock",
        "horizontalRule",
        "hardBreak",
        "image",
        "embed",
      ].sort(),
    );
    expect(registry.markTypes().sort()).toEqual(["bold", "italic", "link"]);
  });

  it("refuses unknown types and attributes", () => {
    for (const bad of [
      { type: "table" },
      paragraph(text("x", { type: "strike" })),
      { type: "heading", attrs: { level: 1, id: "anchor" } },
      image({ media: "m", alt: "", href: "https://example.com" }),
      { type: "embed", attrs: { url: "https://vimeo.com/1", provider: "vimeo" } },
    ]) {
      expect(registry.documentSchema.safeParse(doc(bad)).success).toBe(false);
    }
    expect(
      registry.documentSchema.safeParse(doc({ type: "heading", attrs: { level: 1 } })).success,
    ).toBe(true);
  });

  it("applies the link rule to marks", () => {
    const parse = (href: string) =>
      registry.documentSchema.safeParse(doc(paragraph(text("x", link(href)))));
    expect(parse("https://example.com").success).toBe(true);
    const refused = parse(" JaVaScRiPt:alert(1)");
    expect(refused.error?.issues[0]?.path).toEqual([
      "content",
      0,
      "content",
      0,
      "marks",
      0,
      "attrs",
      "href",
    ]);
  });

  it("stores only the normalized embed URL, at any depth", () => {
    const parsed = registry.documentSchema.parse(
      doc({
        type: "blockquote",
        content: [{ type: "embed", attrs: { url: "https://youtu.be/aqz-KE-bpKQ?si=x" } }],
      }),
    );
    expect(parsed.content[0]?.content?.[0]?.attrs).toEqual({
      url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
    });
    expect(
      registry.documentSchema.safeParse(
        doc({ type: "embed", attrs: { url: "https://evil.example/v" } }),
      ).success,
    ).toBe(false);
  });

  it("finds the media of images at any depth", () => {
    const document = registry.documentSchema.parse(
      doc(image({ media: "one", alt: "" }), {
        type: "blockquote",
        content: [image({ media: "two", alt: null })],
      }),
    );
    expect(registry.mediaReferences(document)).toEqual([
      { id: "one", path: ["content", 0, "attrs", "media"] },
      { id: "two", path: ["content", 1, "content", 0, "attrs", "media"] },
    ]);
  });

  it("finds the media of any attribute marked as one, in any node type", () => {
    const custom = createBaseContentRegistry();
    custom.registerNode({
      name: "test/gallery",
      group: "block",
      attrs: z.strictObject({
        cover: z.string().meta(MEDIA_ID).nullable().optional(),
        images: z.array(z.string().meta(MEDIA_ID)),
        title: z.string(),
      }),
    });
    const document = custom.documentSchema.parse(
      doc({ type: "test/gallery", attrs: { cover: "c", images: ["a", "b"], title: "not-media" } }),
    );
    expect(custom.mediaReferences(document)).toEqual([
      { id: "c", path: ["content", 0, "attrs", "cover"] },
      { id: "a", path: ["content", 0, "attrs", "images", 0] },
      { id: "b", path: ["content", 0, "attrs", "images", 1] },
    ]);
  });

  it("refuses an image without alt only when publishing", () => {
    const collection = {
      slug: "notes",
      labels: { singular: "Note", plural: "Notes" },
      fields: [{ name: "body", label: "Body", type: "richText" as const }],
    };
    const values = {
      body: doc(image({ media: "a", alt: null }), image({ media: "b", alt: "" })),
    };
    const options = { document: registry.documentSchema };
    expect(
      collectionToEntrySchema(collection, { ...options, mode: "draft" }).safeParse(values).success,
    ).toBe(true);
    const published = collectionToEntrySchema(collection, options).safeParse(values);
    expect(published.error && issuesFromZod(published.error, values)).toEqual([
      expect.objectContaining({
        path: ["body", "content", 0, "attrs", "alt"],
        code: "alt_required",
      }),
    ]);
  });
});
