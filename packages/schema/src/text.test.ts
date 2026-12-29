import { describe, expect, it } from "vitest";
import type { ContentDocument, ContentNode } from "./document.ts";
import { plainText, shorten } from "./text.ts";

const text = (value: string, marks?: ContentNode["marks"]): ContentNode => ({
  type: "text",
  text: value,
  ...(marks && { marks }),
});
const doc = (...content: ContentNode[]): ContentDocument => ({ type: "doc", version: 1, content });
const paragraph = (...content: ContentNode[]): ContentNode => ({ type: "paragraph", content });

describe("plainText", () => {
  it("keeps the prose of text nodes, blocks apart, whitespace collapsed", () => {
    const document = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Title")] },
      paragraph(text("Bold", [{ type: "bold" }]), text("  and\nplain")),
      { type: "image", attrs: { src: "media:1", alt: "An alt text that is not prose" } },
      { type: "codeBlock", content: [text("const secret = 1;")] },
      paragraph(text("One"), { type: "hardBreak" }, text("two")),
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph(text("Item"))] }],
      },
    );
    expect(plainText(document)).toBe("Title Bold and plain One two Item");
  });

  it("gives nothing for an empty document", () => {
    expect(plainText(doc())).toBe("");
    expect(plainText(doc(paragraph()))).toBe("");
  });
});

describe("shorten", () => {
  it("keeps a text that fits, and cuts a longer one at a word with an ellipsis", () => {
    expect(shorten("  A short   one ", 160)).toBe("A short one");
    const long = `${"word ".repeat(60)}end`;
    const cut = shorten(long, 160) ?? "";
    expect(cut.endsWith("word…")).toBe(true);
    expect([...cut].length).toBeLessThanOrEqual(161);
    expect(shorten("Ends here, then.".padEnd(200, " x"), 11)).toBe("Ends here…");
  });

  it("counts characters, not UTF-16 units, and cuts a single long word", () => {
    expect(shorten("😀".repeat(10), 10)).toBe("😀".repeat(10));
    expect(shorten("a".repeat(20), 10)).toBe(`${"a".repeat(10)}…`);
  });

  it("gives null for an empty text", () => {
    expect(shorten("   ", 160)).toBeNull();
  });
});
