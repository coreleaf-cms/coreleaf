import type { Node as PMNode } from "@tiptap/pm/model";

/**
 * The position of a node given by the indices of an error's path
 * (`content.3.content.0.attrs.alt` → `[3, 0]`), or `null` when the document
 * no longer has it.
 */
export function positionOf(doc: PMNode, indices: readonly number[]): number | null {
  let parent = doc;
  let start = 0;
  let position: number | null = null;
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= parent.childCount) return null;
    let offset = 0;
    for (let i = 0; i < index; i += 1) offset += parent.child(i).nodeSize;
    position = start + offset;
    parent = parent.child(index);
    start = position + 1;
  }
  return position;
}

/** The node indices of a path inside a document: `content.3.content.0.attrs.alt` → `[3, 0]`. */
export function nodeIndices(path: string): number[] {
  const parts = path.split(".");
  const out: number[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (parts[i] !== "content") break;
    out.push(Number(parts[i + 1]));
  }
  return out;
}
