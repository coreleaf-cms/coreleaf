import { createBaseContentRegistry } from "@coreleaf/schema";
import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { EDITOR_ONLY_ATTRS } from "./document.ts";
import { createExtensions } from "./extensions.ts";

/** The editor and the server must know exactly the same content (ADR 0022). */

const registry = createBaseContentRegistry();
const editor = getSchema(createExtensions(registry));
const server = registry.toProseMirrorSchema();

const groups = (group: string | undefined) => (group ?? "").split(" ").filter(Boolean).sort();
const shape = (schema: typeof server, name: string) => {
  const type = schema.nodes[name];
  if (type === undefined) throw new Error(`No node "${name}"`);
  const allowed = Object.values(schema.marks)
    .filter((mark) => type.inlineContent && type.allowsMarkType(mark))
    .map((mark) => mark.name)
    .sort();
  return {
    content: type.spec.content ?? "",
    groups: groups(type.spec.group),
    inline: type.isInline,
    marks: allowed,
  };
};

describe("editor schema", () => {
  it("has the nodes and marks of the registry, no more and no fewer", () => {
    expect(Object.keys(editor.nodes).sort()).toEqual(Object.keys(server.nodes).sort());
    expect(Object.keys(editor.marks).sort()).toEqual(Object.keys(server.marks).sort());
  });

  it.each(Object.keys(server.nodes))("agrees on the content, groups and marks of %s", (name) => {
    expect(shape(editor, name)).toEqual(shape(server, name));
  });

  it("declares the attributes of the registry, and others only when listed", () => {
    const types = [
      ...Object.entries(editor.nodes).map(([name, type]) => ({
        name,
        attrs: Object.keys(type.spec.attrs ?? {}),
        definition: registry.getNode(name)?.attrs,
      })),
      ...Object.entries(editor.marks).map(([name, type]) => ({
        name,
        attrs: Object.keys(type.spec.attrs ?? {}),
        definition: registry.getMark(name)?.attrs,
      })),
    ];
    for (const { name, attrs, definition } of types) {
      const declared = Object.keys(
        (definition as { shape?: Record<string, unknown> } | undefined)?.shape ?? {},
      );
      expect(attrs.sort(), name).toEqual([...declared, ...(EDITOR_ONLY_ATTRS[name] ?? [])].sort());
    }
  });
});
