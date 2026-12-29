import { createExtensions } from "@coreleaf/editor";
import { createBaseContentRegistry } from "@coreleaf/schema";
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { insertBlock } from "./insert.ts";

const extensions = createExtensions(createBaseContentRegistry());
const image = { type: "image", attrs: { media: "m", alt: "" } };
const embed = { type: "embed", attrs: { url: "https://vimeo.com/1" } };
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

/** An editor without a view: state and commands only. */
const editorWith = (...content: object[]) =>
  new Editor({ element: null, extensions, content: { type: "doc", content }, injectCSS: false });
const types = (editor: Editor) => editor.getJSON().content?.map((node) => node.type);

describe("insertBlock", () => {
  it("goes after a selected image instead of replacing it", () => {
    const editor = editorWith(image, paragraph("after"));
    editor.commands.setNodeSelection(0);
    insertBlock(editor, embed);
    expect(types(editor)).toEqual(["image", "embed", "paragraph"]);
  });

  it("goes after the block with the cursor or a selection", () => {
    const editor = editorWith(paragraph("keep me"));
    editor.commands.setTextSelection({ from: 1, to: 5 });
    insertBlock(editor, embed);
    expect(types(editor)).toEqual(["paragraph", "embed"]);
    expect(editor.getText()).toContain("keep me");
  });

  it("takes an empty line", () => {
    const editor = editorWith({ type: "paragraph" });
    insertBlock(editor, embed);
    expect(types(editor)?.[0]).toBe("embed");
  });
});
