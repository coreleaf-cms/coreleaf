import type { ContentDocument, ContentNode } from "@coreleaf/schema";
import type { JSONContent } from "@tiptap/core";

/**
 * Between the stored document and the editor's JSON. ProseMirror writes every
 * attribute it declares; the stored form keeps only those with a value, and
 * none that the editor declares and the registry does not.
 */

/** Attributes Tiptap declares that the registry does not have. */
export const EDITOR_ONLY_ATTRS: Readonly<Record<string, readonly string[]>> = {
  orderedList: ["type"],
};

/** Values that say nothing: dropped so that opening and saving changes nothing. */
const DEFAULTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  orderedList: { start: 1 },
};

function storedAttrs(type: string, attrs: Record<string, unknown> | undefined) {
  const kept = Object.entries(attrs ?? {}).filter(([name, value]) => {
    if (EDITOR_ONLY_ATTRS[type]?.includes(name) === true) return false;
    // `image.alt: null` means "not filled in", which is stored as such.
    if (value === null || value === undefined) return type === "image" && name === "alt";
    return DEFAULTS[type]?.[name] !== value;
  });
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

function storedNode(json: JSONContent): ContentNode {
  const type = json.type ?? "";
  const attrs = storedAttrs(type, json.attrs);
  const marks = json.marks?.map((mark): NonNullable<ContentNode["marks"]>[number] => {
    const own = storedAttrs(mark.type, mark.attrs);
    return { type: mark.type, ...(own !== undefined && { attrs: own }) };
  });
  return {
    type,
    ...(attrs !== undefined && { attrs }),
    ...(json.content !== undefined && { content: json.content.map(storedNode) }),
    ...(marks !== undefined && marks.length > 0 && { marks }),
    ...(json.text !== undefined && { text: json.text }),
  };
}

/** The document to store for the editor's `getJSON()`. */
export function toDocument(json: JSONContent): ContentDocument {
  return { type: "doc", version: 1, content: (json.content ?? []).map(storedNode) };
}

/** The content to open the editor with. Only for documents the registry accepts. */
export function toEditorContent(document: ContentDocument): JSONContent {
  return { type: "doc", content: document.content as JSONContent[] };
}
