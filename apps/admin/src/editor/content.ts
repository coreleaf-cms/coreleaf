import type { ContentDocument, ContentRegistry } from "@coreleaf/schema";

/** What the editor does with a stored value, apart from React so it can be tested. */

export type Loaded =
  /** A document the editor can open without losing anything; `null` is an empty one. */
  | { kind: "editable"; document: ContentDocument | null }
  /** Something the registry does not know: never opened, so never rewritten (ADR 0022). */
  | { kind: "unknown" };

export function loadValue(registry: ContentRegistry, value: unknown): Loaded {
  if (value === null || value === undefined) return { kind: "editable", document: null };
  const parsed = registry.documentSchema.safeParse(value);
  // The value as it is, not as parsed: opening must not normalize anything.
  return parsed.success
    ? { kind: "editable", document: value as ContentDocument }
    : { kind: "unknown" };
}

/** The value of a field for what the editor holds: no document when nothing was written. */
export function fieldValue(document: ContentDocument): ContentDocument | null {
  const [first, ...rest] = document.content;
  const empty =
    first === undefined ||
    (rest.length === 0 && first.type === "paragraph" && (first.content?.length ?? 0) === 0);
  return empty ? null : document;
}

/** Plain text of a document, for the read-only preview. */
export function textOf(node: unknown): string {
  if (node === null || typeof node !== "object") return "";
  const { text, content } = node as { text?: unknown; content?: unknown };
  const own = typeof text === "string" ? text : "";
  return Array.isArray(content) ? own + content.map(textOf).join(" ") : own;
}
