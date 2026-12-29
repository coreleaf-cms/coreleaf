import { createExtensions } from "@coreleaf/editor";
import { createBaseContentRegistry } from "@coreleaf/schema";
import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { nodeIndices, positionOf } from "./positions.ts";

const schema = getSchema(createExtensions(createBaseContentRegistry()));
const image = { type: "image", attrs: { media: "m", alt: null } };
const paragraph = { type: "paragraph", content: [{ type: "text", text: "abc" }] };
const doc = schema.nodeFromJSON({
  type: "doc",
  content: [paragraph, image, { type: "blockquote", content: [paragraph, image] }],
});

describe("positionOf", () => {
  it("finds the node of an error's path, at any depth", () => {
    for (const path of ["content.1.attrs.alt", "content.2.content.1.attrs.alt"]) {
      const position = positionOf(doc, nodeIndices(path));
      expect(position).not.toBeNull();
      expect(doc.nodeAt(position ?? 0)?.type.name).toBe("image");
    }
    expect(nodeIndices("content.2.content.1.attrs.alt")).toEqual([2, 1]);
  });

  it("gives null for a node that is no longer there", () => {
    expect(positionOf(doc, [7])).toBeNull();
    expect(positionOf(doc, [2, 5])).toBeNull();
  });
});
