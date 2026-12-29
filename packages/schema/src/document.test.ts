import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type ContentDocument, DocumentSchema } from "./document.ts";
import { createContentRegistry } from "./registry.ts";

function setupRegistry() {
  const registry = createContentRegistry();
  registry.registerNode({ name: "paragraph", group: "block", content: "inline*" });
  registry.registerNode({
    name: "heading",
    group: "block",
    content: "inline*",
    attrs: z.strictObject({ level: z.int().min(1).max(6) }),
  });
  registry.registerNode({ name: "blockquote", group: "block", content: "block+" });
  registry.registerNode({ name: "bulletList", group: "block", content: "listItem+" });
  registry.registerNode({ name: "listItem", content: "paragraph block*" });
  registry.registerNode({ name: "columns", group: "block", content: "column{2,4}" });
  registry.registerNode({ name: "column", content: "block+" });
  registry.registerNode({ name: "codeBlock", group: "block", content: "text*", marks: "" });
  registry.registerNode({ name: "hardBreak", group: "inline" });
  registry.registerNode({ name: "horizontalRule", group: "block" });
  registry.registerMark({ name: "bold" });
  registry.registerMark({ name: "link", attrs: z.strictObject({ href: z.url() }) });
  return registry;
}

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

const validDoc: ContentDocument = {
  type: "doc",
  version: 1,
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Hello " },
        { type: "text", text: "world", marks: [{ type: "bold" }] },
        { type: "hardBreak" },
        {
          type: "text",
          text: "link",
          marks: [{ type: "link", attrs: { href: "https://example.com" } }],
        },
      ],
    },
    {
      type: "blockquote",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Quote" }] }],
    },
    { type: "paragraph" },
    { type: "bulletList", content: [{ type: "listItem", content: [p("One")] }] },
    {
      type: "columns",
      content: [
        { type: "column", content: [p("A")] },
        { type: "column", content: [p("B")] },
      ],
    },
    { type: "codeBlock", content: [{ type: "text", text: "const a = 1;" }] },
    { type: "horizontalRule" },
  ],
};

function issuePaths(result: { success: boolean; error?: z.ZodError }): string[] {
  return (result.error?.issues ?? []).map((i) => i.path.join("."));
}

describe("DocumentSchema (structure)", () => {
  it("accepts an empty document", () => {
    expect(DocumentSchema.safeParse({ type: "doc", version: 1, content: [] }).success).toBe(true);
  });

  it("accepts a nested tree", () => {
    expect(DocumentSchema.safeParse(validDoc).success).toBe(true);
  });

  it.each([
    ["root type other than doc", { type: "paragraph", version: 1, content: [] }],
    ["unknown version", { type: "doc", version: 2, content: [] }],
    ["missing version", { type: "doc", content: [] }],
    ["content is not an array", { type: "doc", version: 1, content: {} }],
    ["unknown root property", { type: "doc", version: 1, content: [], extra: true }],
    ["node without type", { type: "doc", version: 1, content: [{ content: [] }] }],
    ["node with unknown property", { type: "doc", version: 1, content: [{ type: "p", x: 1 }] }],
    ["invalid type name", { type: "doc", version: 1, content: [{ type: "1bad" }] }],
    ["input is not an object", "doc"],
  ])("rejects: %s", (_label, input) => {
    expect(DocumentSchema.safeParse(input).success).toBe(false);
  });

  it("rejects empty text nodes or text nodes without text", () => {
    const empty = DocumentSchema.safeParse({
      type: "doc",
      version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: "" }] }],
    });
    expect(issuePaths(empty)).toContain("content.0.content.0.text");

    const missing = DocumentSchema.safeParse({
      type: "doc",
      version: 1,
      content: [{ type: "paragraph", content: [{ type: "text" }] }],
    });
    expect(missing.success).toBe(false);
  });

  it("rejects text on non-text nodes and content on text nodes", () => {
    const result = DocumentSchema.safeParse({
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", text: "no" },
        { type: "paragraph", content: [{ type: "text", text: "a", content: [] }] },
      ],
    });
    expect(issuePaths(result)).toEqual(
      expect.arrayContaining(["content.0.text", "content.1.content.0.content"]),
    );
  });

  it("validates recursively at any depth", () => {
    let node: Record<string, unknown> = { type: "text", text: "" };
    for (let i = 0; i < 20; i++) node = { type: "blockquote", content: [node] };
    expect(DocumentSchema.safeParse({ type: "doc", version: 1, content: [node] }).success).toBe(
      false,
    );
  });
});

describe("createContentRegistry", () => {
  it("validates a document with registered types", () => {
    const registry = setupRegistry();
    const result = registry.documentSchema.safeParse(validDoc);
    expect(result.error?.issues).toBeUndefined();
    expect(result.success).toBe(true);
  });

  it("comes with only text registered", () => {
    const registry = createContentRegistry();
    expect(registry.nodeTypes()).toEqual(["text"]);
    expect(registry.markTypes()).toEqual([]);
  });

  it("recognizes types registered after the schema was created", () => {
    const registry = createContentRegistry();
    const doc = { type: "doc", version: 1, content: [{ type: "acme/callout" }] };
    expect(registry.documentSchema.safeParse(doc).success).toBe(false);
    registry.registerNode({ name: "acme/callout", group: "block" });
    expect(registry.documentSchema.safeParse(doc).success).toBe(true);
  });

  it("registries are independent", () => {
    const a = createContentRegistry();
    const b = createContentRegistry();
    a.registerNode({ name: "paragraph", group: "block", content: "inline*" });
    expect(b.hasNode("paragraph")).toBe(false);
  });

  it("rejects duplicate, reserved or invalid registrations", () => {
    const registry = setupRegistry();
    expect(() => registry.registerNode({ name: "paragraph", group: "block" })).toThrow(
      /already registered/,
    );
    expect(() => registry.registerNode({ name: "doc" })).toThrow(/reserved/);
    expect(() => registry.registerNode({ name: "text" })).toThrow(/reserved/);
    expect(() => registry.registerMark({ name: "bold" })).toThrow(/already registered/);
    expect(() => registry.registerMark({ name: "paragraph" })).toThrow(/already registered/);
    expect(() => registry.registerNode({ name: "bad name" })).toThrow();
    expect(() => registry.registerNode({ name: "x", group: "block, inline" })).toThrow();
    expect(() => registry.registerNode({ name: "y", content: "" })).toThrow();
  });

  it("builds a ProseMirror schema shared with the editor", () => {
    const schema = setupRegistry().toProseMirrorSchema();
    const node = (name: string) => schema.nodes[name];
    expect(node("listItem")?.spec.content).toBe("paragraph block*");
    expect(node("hardBreak")?.isInline).toBe(true);
    expect(node("columns")?.isBlock).toBe(true);
    expect(Object.keys(schema.marks)).toEqual(["bold", "link"]);
  });

  it("reports an invalid content expression as a registry issue", () => {
    const registry = createContentRegistry();
    registry.registerNode({ name: "list", group: "block", content: "missingItem+" });
    const result = registry.documentSchema.safeParse({ type: "doc", version: 1, content: [] });
    expect(result.error?.issues[0]?.message).toMatch(/Invalid content registry/);
    expect(() => registry.toProseMirrorSchema()).toThrow();
  });

  it("supports a custom doc content expression", () => {
    const registry = createContentRegistry({ docContent: "heading block*" });
    registry.registerNode({ name: "heading", group: "block", content: "inline*" });
    registry.registerNode({ name: "paragraph", group: "block", content: "inline*" });
    const doc = (content: unknown[]) => ({ type: "doc", version: 1, content });
    expect(registry.documentSchema.safeParse(doc([p("x")])).success).toBe(false);
    expect(registry.documentSchema.safeParse(doc([{ type: "heading" }, p("x")])).success).toBe(
      true,
    );
  });

  it.each([
    ["unregistered node", [{ type: "unknown" }], "content.0.type"],
    ["inline node at block level", [{ type: "text", text: "x" }], "content"],
    [
      "block inside inline content",
      [{ type: "paragraph", content: [{ type: "paragraph" }] }],
      "content.0.content",
    ],
    [
      "content in a leaf node",
      [{ type: "horizontalRule", content: [p("x")] }],
      "content.0.content",
    ],
    ["list item outside a list", [{ type: "bulletList", content: [p("x")] }], "content.0.content"],
    ["empty list", [{ type: "bulletList", content: [] }], "content.0.content"],
    [
      "list item that does not start with a paragraph",
      [
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [{ type: "horizontalRule" }] }],
        },
      ],
      "content.0.content.0.content",
    ],
    [
      "one column where two to four are required",
      [{ type: "columns", content: [{ type: "column", content: [p("A")] }] }],
      "content.0.content",
    ],
    [
      "nested error keeps its path",
      [{ type: "blockquote", content: [{ type: "columns", content: [] }] }],
      "content.0.content.0.content",
    ],
    [
      "invalid attrs",
      [{ type: "heading", attrs: { level: 9 }, content: [] }],
      "content.0.attrs.level",
    ],
    ["missing attrs", [{ type: "heading" }], "content.0.attrs.level"],
    [
      "attrs on a node without an attrs schema",
      [{ type: "paragraph", attrs: { a: 1 } }],
      "content.0.attrs",
    ],
    [
      "unregistered mark",
      [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "italic" }] }] }],
      "content.0.content.0.marks.0.type",
    ],
    [
      "invalid mark attrs",
      [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "x", marks: [{ type: "link", attrs: { href: "no-url" } }] },
          ],
        },
      ],
      "content.0.content.0.marks.0.attrs.href",
    ],
    [
      "mark not allowed by the parent",
      [
        {
          type: "codeBlock",
          content: [
            { type: "text", text: "a" },
            { type: "text", text: "b", marks: [{ type: "bold" }] },
          ],
        },
      ],
      "content.0.content.1.marks",
    ],
    [
      "marks on a block node",
      [{ type: "paragraph", marks: [{ type: "bold" }] }],
      "content.0.marks",
    ],
  ])("rejects: %s", (_label, content, expectedPath) => {
    const result = setupRegistry().documentSchema.safeParse({ type: "doc", version: 1, content });
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toContain(expectedPath);
  });
});
