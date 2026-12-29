import type { ContentDocument, ContentNode, Mark } from "../document.ts";

/** Small builders to keep the fixtures readable. */

type Inline = ContentNode | string;
type Attrs = Record<string, unknown>;

const inline = (children: Inline[]): ContentNode[] =>
  children.map((c) => (typeof c === "string" ? { type: "text", text: c } : c));

export const doc = (...content: ContentNode[]): ContentDocument => ({
  type: "doc",
  version: 1,
  content,
});

export const node = (type: string, attrs?: Attrs, ...content: Inline[]): ContentNode => ({
  type,
  ...(attrs !== undefined && { attrs }),
  ...(content.length > 0 && { content: inline(content) }),
});

export const marked = (text: string, ...marks: Mark[]): ContentNode => ({
  type: "text",
  text,
  marks,
});

export const bold = (text: string): ContentNode => marked(text, { type: "bold" });
export const italic = (text: string): ContentNode => marked(text, { type: "italic" });
export const link = (text: string, href: string, ...extra: Mark[]): ContentNode =>
  marked(text, { type: "link", attrs: { href } }, ...extra);

export const p = (...content: Inline[]): ContentNode => node("paragraph", undefined, ...content);
export const h = (level: number, ...content: Inline[]): ContentNode =>
  node("heading", { level }, ...content);
export const li = (...content: ContentNode[]): ContentNode =>
  node("listItem", undefined, ...content);
export const ul = (...items: ContentNode[]): ContentNode => node("bulletList", undefined, ...items);
/** List items that hold a single paragraph each. */
export const simpleList = (...items: Inline[]): ContentNode => ul(...items.map((i) => li(p(i))));
