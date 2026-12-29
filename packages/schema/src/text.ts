// Plain text of documents, and texts cut at a word: how the core summarizes
// an entry (ADR 0046) and how a plugin shortens it.
import type { ContentDocument, ContentNode } from "./document.ts";

/** Node types whose text is not prose: code, and what has no text of its own. */
const SKIPPED = new Set(["codeBlock"]);

function collect(node: ContentNode, out: string[]): void {
  if (SKIPPED.has(node.type)) return;
  if (node.type === "text") {
    out.push(node.text ?? "");
    return;
  }
  if (node.type === "hardBreak") {
    out.push(" ");
    return;
  }
  // A block's text never runs into the next block's.
  out.push(" ");
  for (const child of node.content ?? []) collect(child, out);
  out.push(" ");
}

/**
 * A document's prose as one line: text nodes only (no image `alt`, no code
 * blocks), whitespace collapsed. An empty document gives `""`.
 */
export function plainText(document: ContentDocument): string {
  const out: string[] = [];
  for (const node of document.content) collect(node, out);
  return out.join("").replace(/\s+/g, " ").trim();
}

/**
 * A text cut to about `max` characters at a word, with "…"; whitespace
 * collapsed. A text that fits is returned whole; an empty one gives `null`.
 */
export function shorten(text: string, max: number): string | null {
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") return null;
  const characters = [...line];
  if (characters.length <= max) return line;
  const cut = characters.slice(0, max).join("");
  const space = cut.lastIndexOf(" ");
  // A single word longer than the limit is cut where the limit falls.
  const kept = (space > 0 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?…-]+$/u, "");
  return `${kept}…`;
}
