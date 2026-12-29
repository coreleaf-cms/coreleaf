import { Node } from "@tiptap/core";

/**
 * An image of the media library: its id and alternative text, never a URL; its
 * content is the caption. Only the editor's own markup is parsed back, so a
 * pasted `<img>` never becomes one.
 */
export const Image = Node.create({
  name: "image",
  group: "block",
  content: "inline*",
  addAttributes: () => ({
    media: {
      default: null,
      parseHTML: (element) => element.getAttribute("data-media"),
      renderHTML: ({ media }) => ({ "data-media": media }),
    },
    // `null`: not filled in; `""`: decorative.
    alt: {
      default: null,
      parseHTML: (element) => element.getAttribute("data-alt"),
      renderHTML: ({ alt }) => (alt === null ? {} : { "data-alt": alt }),
    },
  }),
  parseHTML: () => [{ tag: "figure[data-media]", contentElement: "figcaption" }],
  renderHTML: ({ HTMLAttributes }) => ["figure", HTMLAttributes, ["figcaption", 0]],
});
