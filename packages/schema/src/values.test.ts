import { describe, expect, it } from "vitest";
import type { Field } from "./collection.ts";
import { emptyValues, withDefaults, withoutNulls } from "./values.ts";

const fields = [
  { name: "title", type: "text", required: false, default: "Untitled" },
  {
    name: "tags",
    type: "select",
    required: false,
    multiple: true,
    options: [{ value: "a", label: "A" }],
    default: ["a"],
  },
  { name: "body", type: "richText", required: false },
  {
    name: "gallery",
    type: "group",
    required: false,
    multiple: true,
    fields: [{ name: "alt", type: "text", required: false, default: "image" }],
  },
] as Field[];

describe("values shared by the server and the admin", () => {
  it("reads null as no value, also inside groups", () => {
    expect(
      withoutNulls({ title: null, gallery: [{ alt: null }], body: { type: "doc", content: [] } }),
    ).toEqual({ gallery: [{}], body: { type: "doc", content: [] } });
  });

  it("fills defaults only where the value is absent, with copies", () => {
    const filled = withDefaults(fields, { title: null, gallery: [{}] });
    expect(filled).toEqual({ title: null, tags: ["a"], gallery: [{ alt: "image" }] });
    (filled["tags"] as string[]).push("b");
    expect(withDefaults(fields, {})["tags"]).toEqual(["a"]);
  });

  it("starts a new form with the defaults, and null or an empty list elsewhere", () => {
    expect(emptyValues(fields)).toEqual({
      title: "Untitled",
      tags: ["a"],
      body: null,
      gallery: [],
    });
  });
});
