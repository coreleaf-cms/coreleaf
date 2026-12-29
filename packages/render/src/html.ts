import type { VNode } from "preact";
import { renderToString } from "preact-render-to-string";

/** A Preact tree as HTML, synchronously (ADR 0005): templates are never async. */
export function renderToHtml(tree: VNode): string {
  return renderToString(tree);
}
