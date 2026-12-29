import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * A hint in an empty document: a decoration with `class="is-empty"` and
 * `data-placeholder` on its only paragraph, which the admin's CSS shows with
 * `::before { content: attr(data-placeholder) }`. Attributes, not styles: the
 * admin's policy has no `'unsafe-inline'` (ADR 0018). Our own plugin: Tiptap's
 * placeholder is in `@tiptap/extensions`, one more package for a few lines.
 */

export interface PlaceholderOptions {
  /** The hint; empty, none. */
  text: string;
}

/** The decorations of a document: one, on its only paragraph, when it is empty. */
export function placeholderDecorations(doc: PMNode, text: string): DecorationSet {
  const only = doc.childCount === 1 ? doc.firstChild : null;
  if (text === "" || only === null || only.type.name !== "paragraph" || only.content.size > 0) {
    return DecorationSet.empty;
  }
  return DecorationSet.create(doc, [
    Decoration.node(0, only.nodeSize, { class: "is-empty", "data-placeholder": text }),
  ]);
}

export const Placeholder = Extension.create<PlaceholderOptions>({
  name: "placeholder",
  addOptions: () => ({ text: "" }),
  addProseMirrorPlugins() {
    const { text } = this.options;
    return [
      new Plugin({
        key: new PluginKey("placeholder"),
        props: { decorations: (state) => placeholderDecorations(state.doc, text) },
      }),
    ];
  },
});
