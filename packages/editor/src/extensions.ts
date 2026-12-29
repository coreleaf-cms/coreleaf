import type { ContentRegistry } from "@coreleaf/schema";
import { type Extensions, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Embed } from "./embed.ts";
import { Image } from "./image.ts";
import { Link } from "./link.ts";
import { PasteRules, type PasteRulesOptions } from "./paste.ts";
import { Placeholder } from "./placeholder.ts";
import { type PluginBlockSpec, pluginBlockNode } from "./plugin-block.ts";

/**
 * The editor's extensions, from the registry (ADR 0022): each one of the
 * starter kit is on only when the registry has its node or mark, and what the
 * kit has beyond the registry is turned off by name.
 */
export function createExtensions(
  registry: ContentRegistry,
  options: Partial<PasteRulesOptions> & {
    placeholder?: string;
    /** Plugins' blocks (ADR 0036): only those the registry has. */
    blocks?: readonly PluginBlockSpec[];
  } = {},
): Extensions {
  const node = (name: string) => (registry.hasNode(name) ? {} : (false as const));
  const mark = (name: string) => (registry.hasMark(name) ? {} : (false as const));
  const Document = Node.create({
    name: "doc",
    topNode: true,
    content: registry.toProseMirrorSchema().topNodeType.spec.content ?? "",
  });
  return [
    Document,
    StarterKit.configure({
      // The registry says what a document holds; the kit's requires a block.
      document: false,
      paragraph: node("paragraph"),
      heading: node("heading"),
      bulletList: node("bulletList"),
      orderedList: node("orderedList"),
      listItem: node("listItem"),
      blockquote: node("blockquote"),
      codeBlock: node("codeBlock"),
      horizontalRule: node("horizontalRule"),
      hardBreak: node("hardBreak"),
      bold: mark("bold"),
      italic: mark("italic"),
      // Behaviour, not content; the gap cursor is on by default.
      dropcursor: {},
      listKeymap: {},
      undoRedo: {},
      // Not in the registry, or replaced by the editor's own.
      strike: false,
      code: false,
      underline: false,
      link: false,
      // It would add a paragraph to every document that ends with a block.
      trailingNode: false,
    }),
    ...(registry.hasNode("image") ? [Image] : []),
    ...(registry.hasNode("embed") ? [Embed] : []),
    ...(registry.hasMark("link") ? [Link] : []),
    ...(options.blocks ?? []).filter((block) => registry.hasNode(block.type)).map(pluginBlockNode),
    PasteRules.configure(
      options.onImagesDropped === undefined ? {} : { onImagesDropped: options.onImagesDropped },
    ),
    Placeholder.configure({ text: options.placeholder ?? "" }),
  ];
}
