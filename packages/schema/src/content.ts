import { z } from "zod";
import { normalizeEmbedUrl } from "./embed.ts";
import { ALT_REQUIRED } from "./images.ts";
import { isSafeHref } from "./link.ts";
import { createContentRegistry, MEDIA_ID } from "./registry.ts";

/**
 * The base nodes and marks of rich text (ADR 0022), the one set the server
 * validates against and the editor is built from. Adding one is a change here.
 */

export const LinkHrefSchema = z
  .string()
  .refine(isSafeHref, { message: "Unsafe or unsupported link", params: { code: "invalid_link" } });

const EmbedUrlSchema = z.string().refine((url) => normalizeEmbedUrl(url) !== null, {
  message: "Only YouTube and Vimeo videos can be embedded",
  params: { code: "invalid_embed" },
});

export function createBaseContentRegistry() {
  const registry = createContentRegistry();
  registry.registerNode({ name: "paragraph", group: "block", content: "inline*" });
  registry.registerNode({
    name: "heading",
    group: "block",
    content: "inline*",
    attrs: z.strictObject({ level: z.int().min(1).max(6) }),
  });
  // `list`: the group the editor's list commands look for.
  registry.registerNode({ name: "bulletList", group: "block list", content: "listItem+" });
  registry.registerNode({
    name: "orderedList",
    group: "block list",
    content: "listItem+",
    attrs: z.strictObject({ start: z.int().positive().optional() }),
  });
  registry.registerNode({ name: "listItem", content: "paragraph block*" });
  registry.registerNode({ name: "blockquote", group: "block", content: "block+" });
  registry.registerNode({
    name: "codeBlock",
    group: "block",
    content: "text*",
    marks: "",
    attrs: z.strictObject({ language: z.string().max(50).optional() }),
  });
  registry.registerNode({ name: "horizontalRule", group: "block" });
  registry.registerNode({ name: "hardBreak", group: "inline" });
  // An image of the media library; its content is the caption. `alt`: `null`
  // is not filled in yet (refused when publishing), `""` is decorative.
  registry.registerNode({
    name: "image",
    group: "block",
    content: "inline*",
    attrs: z.strictObject({
      media: z.string().min(1).meta(MEDIA_ID),
      alt: z.string().max(500).nullable(),
    }),
    // Publishing needs the alternative text, or "" for a decorative image (ADR 0022).
    publish: (attrs) =>
      typeof attrs["alt"] === "string"
        ? []
        : [{ path: ["alt"], message: ALT_REQUIRED, code: "alt_required" }],
  });
  registry.registerNode({
    name: "embed",
    group: "block",
    attrs: z.strictObject({ url: EmbedUrlSchema }),
    normalize: (attrs) => {
      const url = typeof attrs["url"] === "string" ? normalizeEmbedUrl(attrs["url"]) : null;
      return url === null ? attrs : { ...attrs, url: url.url };
    },
  });
  registry.registerMark({ name: "bold" });
  registry.registerMark({ name: "italic" });
  registry.registerMark({ name: "link", attrs: z.strictObject({ href: LinkHrefSchema }) });
  return registry;
}
