import { describe, expect, it } from "vitest";
import { CollectionSchema } from "./collection.ts";
import { publicFields } from "./public-field.ts";
import { SingletonSchema } from "./singleton.ts";

describe("publicFields", () => {
  const collection = CollectionSchema.parse({
    slug: "products",
    labels: { singular: "Product", plural: "Products" },
    fields: [
      {
        name: "name",
        label: "Name",
        type: "text",
        required: true,
        maxLength: 80,
        admin: { multiline: true },
        description: "Shown in listings",
      },
      { name: "price", label: "Price", type: "number", min: 0, decimals: 2, default: "1.00" },
      { name: "launch", label: "Launch", type: "date", mode: "date" },
      {
        name: "size",
        label: "Size",
        type: "select",
        options: [{ value: "s", label: "Small" }],
        admin: { placement: "sidebar" },
      },
      { name: "related", label: "Related", type: "relation", to: "products", multiple: true },
      {
        name: "specs",
        label: "Specs",
        type: "group",
        multiple: true,
        max: 5,
        fields: [{ name: "key", label: "Key", type: "text", renamedFrom: "label" }],
      },
    ],
    slugSource: "name",
  });

  it("gives name, label, type and what reading a value needs, in the definition's order", () => {
    expect(publicFields(collection)).toEqual({
      titleField: "name",
      fields: [
        { name: "name", label: "Name", type: "text" },
        { name: "price", label: "Price", type: "number", decimals: 2 },
        { name: "launch", label: "Launch", type: "date", mode: "date" },
        {
          name: "size",
          label: "Size",
          type: "select",
          options: [{ value: "s", label: "Small" }],
          multiple: false,
        },
        { name: "related", label: "Related", type: "relation", to: "products", multiple: true },
        {
          name: "specs",
          label: "Specs",
          type: "group",
          multiple: true,
          fields: [{ name: "key", label: "Key", type: "text" }],
        },
      ],
    });
  });

  it("never gives the admin's configuration, defaults, rules nor migration hints", () => {
    const text = JSON.stringify(publicFields(collection));
    for (const key of [
      "admin",
      "description",
      "required",
      "maxLength",
      "min",
      "max",
      "default",
      "renamedFrom",
    ]) {
      expect(text).not.toContain(`"${key}"`);
    }
  });

  it("gives a singleton no title field", () => {
    const singleton = SingletonSchema.parse({
      slug: "footer",
      label: "Footer",
      fields: [{ name: "note", label: "Note", type: "richText" }],
    });
    expect(publicFields(singleton)).toEqual({
      titleField: null,
      fields: [{ name: "note", label: "Note", type: "richText" }],
    });
  });

  it("leaves internal fields out (ADR 0043)", () => {
    const notes = CollectionSchema.parse({
      slug: "notes",
      labels: { singular: "Note", plural: "Notes" },
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "secret", label: "Secret", type: "text", public: false },
      ],
    });
    expect(publicFields(notes).fields.map((field) => field.name)).toEqual(["title"]);
  });
});
