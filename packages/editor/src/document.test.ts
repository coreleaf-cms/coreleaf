import { BlockSchema, blockNodeDefinition, createBaseContentRegistry } from "@coreleaf/schema";
import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { toDocument, toEditorContent } from "./document.ts";
import { createExtensions } from "./extensions.ts";
import { cleanHref } from "./link.ts";

const registry = createBaseContentRegistry();
const schema = getSchema(createExtensions(registry));

const text = (value: string, ...marks: { type: string; attrs?: Record<string, unknown> }[]) => ({
  type: "text",
  text: value,
  ...(marks.length > 0 && { marks }),
});
const paragraph = (...content: ReturnType<typeof text>[]) => ({ type: "paragraph", content });
const item = (value: string) => ({ type: "listItem", content: [paragraph(text(value))] });

/** Every base node and mark, as it is stored. */
const everything = {
  type: "doc" as const,
  version: 1 as const,
  content: [
    { type: "heading", attrs: { level: 1 }, content: [text("Title")] },
    {
      type: "paragraph",
      content: [
        text("bold", { type: "bold" }),
        text("italic", { type: "italic" }),
        { type: "hardBreak" },
        text("link", { type: "link", attrs: { href: "/about" } }),
      ],
    },
    { type: "paragraph" },
    { type: "bulletList", content: [item("a")] },
    { type: "orderedList", content: [item("b")] },
    { type: "orderedList", attrs: { start: 3 }, content: [item("c")] },
    { type: "blockquote", content: [paragraph(text("quote"))] },
    { type: "codeBlock", attrs: { language: "ts" }, content: [text("const a = 1;")] },
    { type: "codeBlock", content: [text("plain")] },
    { type: "horizontalRule" },
    { type: "image", attrs: { media: "one", alt: null }, content: [text("Caption")] },
    { type: "image", attrs: { media: "two", alt: "" } },
    { type: "embed", attrs: { url: "https://vimeo.com/76979871/abcdef1234" } },
  ],
};

describe("toDocument", () => {
  it("gives back what the editor opened, valid for the server", () => {
    expect(registry.documentSchema.parse(everything)).toEqual(everything);
    const loaded = schema.nodeFromJSON(toEditorContent(everything));
    loaded.check();
    expect(toDocument(loaded.toJSON())).toEqual(everything);
  });
});

describe("a plugin's block", () => {
  it("is kept as stored, its JSON attrs included, through the editor", () => {
    const withBlocks = createBaseContentRegistry();
    withBlocks.registerNode(
      blockNodeDefinition(
        "acme",
        "hero",
        BlockSchema.parse({
          label: { label: "Hero" },
          attrs: [
            { name: "heading", label: "Heading", type: "text" },
            { name: "image", label: "Image", type: "media", accept: ["image/*"] },
            {
              name: "items",
              label: "Items",
              type: "group",
              multiple: true,
              fields: [{ name: "title", label: "Title", type: "text" }],
            },
          ],
        }),
      ),
    );
    const spec = { type: "acme/hero", attrs: ["heading", "image", "items"] };
    const blockSchema = getSchema(createExtensions(withBlocks, { blocks: [spec] }));
    const stored = {
      type: "doc" as const,
      version: 1 as const,
      content: [
        {
          type: "acme/hero",
          attrs: {
            heading: "Hi",
            image: { media: "one", alt: null },
            items: [{ title: "A" }, { title: "B" }],
          },
        },
        { type: "acme/hero", attrs: { heading: "Only this" } },
      ],
    };
    expect(withBlocks.documentSchema.parse(stored)).toEqual(stored);
    const loaded = blockSchema.nodeFromJSON(toEditorContent(stored));
    loaded.check();
    expect(toDocument(loaded.toJSON())).toEqual(stored);
    // Without the registry's node, no extension: the base schema does not know it.
    expect(
      getSchema(createExtensions(registry, { blocks: [spec] })).nodes["acme/hero"],
    ).toBeUndefined();
  });
});

describe("cleanHref", () => {
  it("trims the ends and encodes inner spaces", () => {
    expect(cleanHref("  https://example.com/a b  ")).toBe("https://example.com/a%20b");
    expect(cleanHref("\n/about\t")).toBe("/about");
  });

  it("refuses what the server refuses", () => {
    for (const href of [" JaVaScRiPt:alert(1)", "java\tscript:alert(1)", "data:text/html,x", ""]) {
      expect(cleanHref(href), JSON.stringify(href)).toBeNull();
    }
  });
});
