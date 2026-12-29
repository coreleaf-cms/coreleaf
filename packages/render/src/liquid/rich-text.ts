// Rich text for a Liquid template (ADR 0058): the core renders the document
// with Preact, as for every theme, and gives the template its HTML as
// `SafeHtml`. A theme replaces a core node with `parts/blocks/<type>.liquid`;
// plugin blocks always render themselves. The part's HTML takes the node's
// place through a placeholder element the core writes and replaces after the
// render: no raw HTML property on any element, and never text a contributor typed,
// which Preact escapes, so no placeholder can be forged.
import { type ContentDocument, type ContentNode, THEME_NODE_ATTRS } from "@coreleaf/schema";
import { Fragment, h } from "preact";
import { renderToString } from "preact-render-to-string";
import {
  type NodeRender,
  type RenderOverrides,
  type RichTextContext,
  renderRichText,
} from "../rich-text.ts";
import { SafeHtml } from "./safe-html.ts";

/** What a theme's part for a core node is given: the node, its children rendered. */
export interface ThemeNodeInput {
  readonly type: string;
  /** In snake_case, as `THEME_NODE_ATTRS` says. */
  readonly attrs: Readonly<Record<string, unknown>>;
  readonly content: SafeHtml;
}

/** A theme's renders of core nodes, by type: `null` leaves a node to the core. */
export type ThemeNodeRender = (input: ThemeNodeInput) => SafeHtml;

/** The core node types a theme may render itself. */
export const THEME_NODE_TYPES: readonly string[] = Object.keys(THEME_NODE_ATTRS);

/**
 * A document's HTML. `themeNodes` replaces core nodes; `attrsOf` gives a
 * node's attributes as the theme sees them (the pipeline resolves media).
 */
export function richTextHtml(
  document: ContentDocument,
  context: RichTextContext,
  overrides: RenderOverrides,
  theme: {
    readonly nodes: Readonly<Record<string, ThemeNodeRender>>;
    readonly attrsOf: (node: ContentNode) => Readonly<Record<string, unknown>>;
  },
): SafeHtml {
  const nonce = [...crypto.getRandomValues(new Uint8Array(9))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const slots: string[] = [];
  const slot = new RegExp(`<cms-slot data-slot="${nonce}-(\\d+)"></cms-slot>`, "g");
  // A node's children may hold placeholders of their own: filled before the part sees them.
  const fill = (html: string) =>
    html.replace(slot, (_, index: string) => slots[Number(index)] ?? "");
  const nodes: Record<string, NodeRender> = { ...overrides.nodes };
  for (const [type, render] of Object.entries(theme.nodes)) {
    if (!THEME_NODE_TYPES.includes(type)) continue;
    nodes[type] = ({ node, children }) => {
      const content = SafeHtml.trusted(fill(renderToString(h(Fragment, null, children))));
      const html = render({ type, attrs: theme.attrsOf(node), content });
      slots.push(html.html);
      return h("cms-slot", { "data-slot": `${nonce}-${slots.length - 1}` });
    };
  }
  const html = renderToString(renderRichText(document, context, { ...overrides, nodes }));
  return SafeHtml.trusted(slots.length === 0 ? html : fill(html));
}
