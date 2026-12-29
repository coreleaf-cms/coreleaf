import { z } from "zod";
import { createContentRegistry } from "../registry.ts";

/**
 * Node and mark types needed by the real-page fixtures. A test registry,
 * not the editor's: it shows what the contract must be able to express.
 */

/** Absolute URL, site-relative path or in-page anchor. */
const Href = z.string().regex(/^(?:https?:\/\/|\/|#|mailto:)\S*$/, "Invalid link");
const MediaId = z.string().min(1);
const Align = z.enum(["left", "center", "right"]);

export function createFixtureRegistry() {
  const r = createContentRegistry();

  // Level 1: rich text.
  r.registerNode({
    name: "paragraph",
    group: "block",
    content: "inline*",
    attrs: z.strictObject({ textAlign: Align.optional() }),
  });
  r.registerNode({
    name: "heading",
    group: "block",
    content: "inline*",
    attrs: z.strictObject({
      level: z.int().min(1).max(6),
      /** Anchor target for in-page links (table of contents). */
      id: z
        .string()
        .regex(/^[a-z0-9-]+$/)
        .optional(),
      textAlign: Align.optional(),
    }),
  });
  r.registerNode({ name: "bulletList", group: "block", content: "listItem+" });
  r.registerNode({
    name: "orderedList",
    group: "block",
    content: "listItem+",
    attrs: z.strictObject({ start: z.int().positive().optional() }),
  });
  r.registerNode({ name: "listItem", content: "paragraph block*" });
  r.registerNode({
    name: "blockquote",
    group: "block",
    content: "paragraph+",
    attrs: z.strictObject({ cite: z.string().optional() }),
  });
  r.registerNode({
    name: "codeBlock",
    group: "block",
    content: "text*",
    marks: "",
    attrs: z.strictObject({ language: z.string().optional() }),
  });
  /** Image; its content is the caption. */
  r.registerNode({
    name: "image",
    group: "block",
    content: "inline*",
    attrs: z.strictObject({
      media: MediaId,
      alt: z.string(),
      href: Href.optional(),
      size: z.enum(["small", "medium", "large", "full"]).optional(),
    }),
  });
  r.registerNode({
    name: "embed",
    group: "block",
    attrs: z.strictObject({
      url: z.url(),
      provider: z.enum(["youtube", "vimeo", "google-maps"]),
      title: z.string().min(1),
    }),
  });
  r.registerNode({ name: "horizontalRule", group: "block" });
  r.registerNode({ name: "hardBreak", group: "inline" });

  // Layout (Gutenberg-like).
  r.registerNode({
    name: "group",
    group: "block",
    content: "block+",
    attrs: z.strictObject({ variant: z.string().optional() }),
  });
  r.registerNode({ name: "columns", group: "block", content: "column{2,6}" });
  r.registerNode({ name: "column", content: "block+" });
  r.registerNode({
    name: "buttons",
    group: "block",
    content: "button+",
    attrs: z.strictObject({ align: Align.optional() }),
  });
  r.registerNode({
    name: "button",
    content: "text*",
    marks: "",
    attrs: z.strictObject({ href: Href, variant: z.enum(["primary", "secondary"]).optional() }),
  });

  // Level 2: sections with defined fields.
  r.registerNode({ name: "hero", group: "block section", content: "heroSlide+" });
  r.registerNode({
    name: "heroSlide",
    content: "(heading | paragraph)",
    attrs: z.strictObject({ image: MediaId, alt: z.string(), tagline: z.string().min(1) }),
  });
  r.registerNode({
    name: "mediaText",
    group: "block section",
    content: "block+",
    attrs: z.strictObject({
      image: MediaId,
      alt: z.string(),
      imagePosition: z.enum(["start", "end"]),
    }),
  });
  r.registerNode({
    name: "cards",
    group: "block section",
    content: "heading card+",
    attrs: z.strictObject({ layout: z.enum(["grid", "carousel"]) }),
  });
  r.registerNode({
    name: "card",
    content: "heading? paragraph*",
    attrs: z.strictObject({ image: MediaId, alt: z.string() }),
  });
  r.registerNode({ name: "logoCloud", group: "block section", content: "heading logo+" });
  r.registerNode({
    name: "logo",
    attrs: z.strictObject({ image: MediaId, alt: z.string().min(1), href: Href.optional() }),
  });

  // Blocks owned by plugins or themes (namespaced).
  r.registerNode({
    name: "contact-forms/form",
    group: "block",
    attrs: z.strictObject({ form: z.string().min(1) }),
  });
  r.registerNode({
    name: "membership/gate",
    group: "block",
    attrs: z.strictObject({ plan: z.string().min(1) }),
  });
  r.registerNode({ name: "festival/rateBanner", group: "block" });

  r.registerMark({ name: "bold" });
  r.registerMark({ name: "italic" });
  r.registerMark({ name: "code" });
  r.registerMark({
    name: "link",
    attrs: z.strictObject({ href: Href, target: z.literal("_blank").optional() }),
  });
  return r;
}
