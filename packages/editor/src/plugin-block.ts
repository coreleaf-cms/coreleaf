import { Node } from "@tiptap/core";

/** A plugin's block as the editor holds it (ADR 0036): its type and its attrs' names. */
export interface PluginBlockSpec {
  /** `<namespace>/<block>`. */
  readonly type: string;
  readonly attrs: readonly string[];
}

/** Its attrs as JSON in `data-attrs`, read back only for the names it declares. */
function attrsFrom(element: HTMLElement, names: readonly string[]): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(element.getAttribute("data-attrs") ?? "{}");
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const values = parsed as Record<string, unknown>;
  return Object.fromEntries(
    names.filter((name) => name in values).map((name) => [name, values[name]]),
  );
}

/**
 * A block of a plugin: one node, a whole that the editor never opens (an
 * atom). Its attrs are JSON; the registry validates them, the admin edits
 * them with a form built from their declaration.
 */
export function pluginBlockNode(spec: PluginBlockSpec) {
  return Node.create({
    name: spec.type,
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
    addAttributes: () =>
      Object.fromEntries(spec.attrs.map((name) => [name, { default: null, rendered: false }])),
    parseHTML: () => [
      {
        tag: `div[data-cms-block="${spec.type}"]`,
        getAttrs: (element) => attrsFrom(element, spec.attrs),
      },
    ],
    renderHTML: ({ node }) => [
      "div",
      { "data-cms-block": spec.type, "data-attrs": JSON.stringify(node.attrs) },
    ],
  });
}
