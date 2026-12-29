import { normalizeEmbedUrl } from "@coreleaf/schema";
import { Node } from "@tiptap/core";

/** A video of an allowed provider, kept as its normalized URL only (ADR 0022). */
export const Embed = Node.create({
  name: "embed",
  group: "block",
  atom: true,
  addAttributes: () => ({
    url: { default: null, renderHTML: ({ url }) => ({ "data-embed": url }) },
  }),
  parseHTML: () => [
    {
      tag: "div[data-embed]",
      getAttrs: (element) => {
        const embed = normalizeEmbedUrl(element.getAttribute("data-embed") ?? "");
        return embed === null ? false : { url: embed.url };
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
});
