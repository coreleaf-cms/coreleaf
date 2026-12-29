import { createBaseContentRegistry } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { fieldValue, loadValue } from "./content.ts";

const registry = createBaseContentRegistry();
const doc = (...content: { type: string; [key: string]: unknown }[]) => ({
  type: "doc" as const,
  version: 1 as const,
  content,
});

describe("loadValue", () => {
  it("opens a known document as it is, and no value as empty", () => {
    const known = doc({ type: "embed", attrs: { url: "https://youtu.be/aqz-KE-bpKQ" } });
    expect(loadValue(registry, known)).toEqual({ kind: "editable", document: known });
    expect(loadValue(registry, null)).toEqual({ kind: "editable", document: null });
  });

  it("does not open a document with an unknown node, mark or attribute", () => {
    for (const unknown of [
      doc({ type: "shop/product" }),
      doc({ type: "heading", attrs: { level: 2, id: "a" } }),
      doc({ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "code" }] }] }),
    ]) {
      expect(loadValue(registry, unknown)).toEqual({ kind: "unknown" });
    }
  });
});

describe("fieldValue", () => {
  it("is empty for a lone empty paragraph", () => {
    expect(fieldValue(doc())).toBeNull();
    expect(fieldValue(doc({ type: "paragraph" }))).toBeNull();
    const rule = doc({ type: "horizontalRule" });
    expect(fieldValue(rule)).toBe(rule);
  });
});
