import { createBaseContentRegistry } from "@coreleaf/schema";
import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createExtensions } from "./extensions.ts";
import { placeholderDecorations } from "./placeholder.ts";

const schema = getSchema(createExtensions(createBaseContentRegistry()));
const doc = (...content: object[]) => schema.nodeFromJSON({ type: "doc", content });
const text = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });

describe("placeholder", () => {
  it("marks the only paragraph of an empty document, with attributes", () => {
    const found = placeholderDecorations(doc({ type: "paragraph" }), "Type").find();
    expect(found).toHaveLength(1);
    expect(found[0]?.from).toBe(0);
    expect((found[0] as unknown as { type: { attrs: object } }).type.attrs).toEqual({
      class: "is-empty",
      "data-placeholder": "Type",
    });
  });

  it("goes away with any content", () => {
    expect(placeholderDecorations(doc(text("a")), "Type").find()).toHaveLength(0);
    expect(
      placeholderDecorations(doc({ type: "paragraph" }, text("a")), "Type").find(),
    ).toHaveLength(0);
    expect(placeholderDecorations(doc({ type: "horizontalRule" }), "Type").find()).toHaveLength(0);
    expect(placeholderDecorations(doc({ type: "paragraph" }), "").find()).toHaveLength(0);
  });
});
