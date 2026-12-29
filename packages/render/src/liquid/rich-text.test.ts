import type { ContentDocument } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { themeNodeAttrs } from "./data.ts";
import { richTextHtml } from "./rich-text.ts";
import { SafeHtml } from "./safe-html.ts";

const doc = (content: ContentDocument["content"]): ContentDocument => ({
  type: "doc",
  version: 1,
  content,
});

const context = { media: () => undefined };
const attrsOf = (node: Parameters<typeof themeNodeAttrs>[0]) => themeNodeAttrs(node, () => null);

describe("Rich text for a Liquid template", () => {
  it("is the core's HTML without overrides", () => {
    const html = richTextHtml(
      doc([{ type: "paragraph", content: [{ type: "text", text: "a <b>" }] }]),
      context,
      {},
      { nodes: {}, attrsOf },
    );
    expect(html).toBeInstanceOf(SafeHtml);
    expect(html.html).toBe("<p>a &lt;b></p>");
  });

  it("puts a theme's part for a core node in its place, nested ones filled first", () => {
    const html = richTextHtml(
      doc([
        { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Title" }] },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }],
            },
          ],
        },
      ]),
      context,
      {},
      {
        nodes: {
          heading: ({ attrs, content }) =>
            SafeHtml.trusted(`<h${attrs["level"]} class="t">${content.html}</h${attrs["level"]}>`),
          listItem: ({ content }) => SafeHtml.trusted(`<li class="i">${content.html}</li>`),
          bulletList: ({ content }) => SafeHtml.trusted(`<ul class="l">${content.html}</ul>`),
        },
        attrsOf,
      },
    );
    expect(html.html).toBe(
      '<h3 class="t">Title</h3><ul class="l"><li class="i"><p>one</p></li></ul>',
    );
  });

  it("never takes a contributor's text for a placeholder, nor a plugin's node for the theme's", () => {
    const forged = '<cms-slot data-slot="00-0"></cms-slot>';
    const html = richTextHtml(
      doc([
        { type: "paragraph", content: [{ type: "text", text: forged }] },
        { type: "acme/callout" },
      ]),
      context,
      { nodes: { "acme/callout": () => "plugin" } },
      {
        nodes: {
          paragraph: ({ content }) => SafeHtml.trusted(`<p>${content.html}</p>`),
          "acme/callout": () => SafeHtml.trusted("theme"),
        },
        attrsOf,
      },
    );
    expect(html.html).toBe("<p>&lt;cms-slot data-slot=&quot;00-0&quot;>&lt;/cms-slot></p>plugin");
  });

  it("gives a core node's attributes as the theme sees them", () => {
    expect(attrsOf({ type: "orderedList" })).toEqual({ start: null });
    expect(attrsOf({ type: "codeBlock", attrs: { language: "ts" } })).toEqual({ language: "ts" });
    expect(attrsOf({ type: "image", attrs: { media: "gone", alt: "A cat" } })).toEqual({
      image: null,
      alt: "A cat",
    });
  });
});
