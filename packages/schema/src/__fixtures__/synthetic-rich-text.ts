import { bold, doc, h, li, marked, node, p } from "./build.ts";

/**
 * Synthetic fixture: none of the real pages had a video embed, a code block,
 * an ordered list or a quote with a citation. Not real content.
 */

export const syntheticRichText = {
  title: "Synthetic rich text",
  body: doc(
    h(2, "Video, code and quotes"),
    node("embed", {
      url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
      provider: "youtube",
      title: "Sample video",
    }),
    node("codeBlock", { language: "ts" }, 'const greeting = "hello";\nconsole.log(greeting);'),
    p("Run ", marked("pnpm test", { type: "code" }), " before committing."),
    node("orderedList", { start: 3 }, li(p("Third")), li(p("Fourth"))),
    node("blockquote", { cite: "https://example.com/source" }, p("A quote with its source.")),
    node(
      "image",
      { media: "media-synthetic-1", alt: "A sample image" },
      "A caption with ",
      bold("bold"),
      " text.",
    ),
  ),
};
