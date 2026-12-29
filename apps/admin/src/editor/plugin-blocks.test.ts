import { BlockSchema } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { formIssues } from "../form/validate.ts";
import { attrsOf, blockFields, editorBlocks, formValuesOf, registryWith } from "./plugin-blocks.ts";

const hero = BlockSchema.parse({
  label: { label: "Hero" },
  attrs: [
    { name: "heading", label: "Heading", type: "text", required: true },
    { name: "link", label: "Link", type: "url" },
    { name: "image", label: "Image", type: "media", accept: ["image/*"] },
    {
      name: "items",
      label: "Items",
      type: "group",
      multiple: true,
      fields: [
        { name: "title", label: "Title", type: "text" },
        { name: "icon", label: "Icon", type: "media", accept: ["image/*"] },
      ],
    },
  ],
  attrLabels: { heading: { es: "Título" }, "items.title": { es: "Nombre" } },
});
const plugin = {
  plugin: "@acme/sections",
  label: { label: "Sections", translations: {} },
  running: true,
  namespace: "acme",
  blocks: { hero },
};
const images = { alt: "Alternative text", decorative: "Decorative image" };

describe("a plugin's block in the editor", () => {
  it("is known by type, and its registry accepts its documents", () => {
    expect([...editorBlocks([plugin]).keys()]).toEqual(["acme/hero"]);
    const registry = registryWith([plugin]);
    expect(registryWith([plugin])).toBe(registry);
    const document = {
      type: "doc",
      version: 1,
      content: [{ type: "acme/hero", attrs: { heading: "Hi" } }],
    };
    expect(registry.documentSchema.safeParse(document).success).toBe(true);
  });

  it("is edited with the generated form: labels in the admin's language, an image as three fields", () => {
    const fields = blockFields(hero, "es-MX", images);
    expect(fields.map((field) => [field.name, field.label])).toEqual([
      ["heading", "Título"],
      ["link", "Link"],
      ["image", "Image"],
      ["image__alt", "Alternative text"],
      ["image__decorative", "Decorative image"],
      ["items", "Items"],
    ]);
    const items = fields.at(-1);
    expect(
      items?.type === "group" && items.fields.map((field) => [field.name, field.label]),
    ).toEqual([
      ["title", "Nombre"],
      ["icon", "Icon"],
      ["icon__alt", "Alternative text"],
      ["icon__decorative", "Decorative image"],
    ]);
  });

  it("gives back the attrs it opened, images and their text included", () => {
    const stored = {
      heading: "Hi",
      image: { media: "m1", alt: "" },
      items: [
        { title: "A", icon: { media: "m2", alt: null } },
        { title: "B", icon: { media: "m3", alt: "A cat" } },
      ],
    };
    expect(attrsOf(hero, formValuesOf(hero, stored))).toEqual(stored);
    // Emptied fields are left out; an image without media is no image.
    const values = formValuesOf(hero, stored);
    values["heading"] = null;
    values["image"] = null;
    expect(attrsOf(hero, values)).toEqual({ items: stored.items });
  });

  it("edits a place as a location field and keeps it without an empty address", () => {
    const map = BlockSchema.parse({
      label: { label: "Map" },
      attrs: [{ name: "place", label: "Place", type: "location", required: true }],
    });
    expect(blockFields(map, "en", images).map((field) => [field.name, field.type])).toEqual([
      ["place", "location"],
    ]);
    const stored = { place: { lat: 19.4326, lng: -99.1332, address: "Zócalo, CDMX" } };
    expect(attrsOf(map, formValuesOf(map, stored))).toEqual(stored);
    const values = formValuesOf(map, {});
    values["place"] = { lat: 19.4326, lng: -99.1332, address: " " };
    expect(attrsOf(map, values)).toEqual({ place: { lat: 19.4326, lng: -99.1332 } });
    values["place"] = { lat: null, lng: null, address: "" };
    expect(attrsOf(map, values)).toEqual({});
    // A coordinate alone is kept, so the block's check names what is missing.
    values["place"] = { lat: 19.4326, lng: null, address: "" };
    expect(attrsOf(map, values)).toEqual({ place: { lat: 19.4326 } });
    const document = (attrs: unknown) => ({
      type: "doc",
      version: 1,
      content: [{ type: "acme/map", attrs }],
    });
    const registry = registryWith([{ ...plugin, blocks: { map } }]);
    expect(registry.documentSchema.safeParse(document(stored)).success).toBe(true);
    expect(registry.documentSchema.safeParse(document({ place: { lat: 19.4 } })).success).toBe(
      false,
    );
    expect(
      registry.documentSchema.safeParse(document({ place: { lat: 91, lng: 0 } })).success,
    ).toBe(false);
  });

  it("checks values as a draft: a required attr waits for publishing, a link is checked now", () => {
    const fields = blockFields(hero, "en", images);
    expect(formIssues(fields, "draft", attrsOf(hero, formValuesOf(hero, {})))).toEqual([]);
    const bad = formValuesOf(hero, {});
    bad["link"] = "javascript:alert(1)";
    expect(formIssues(fields, "draft", bad).map((issue) => issue.path)).toEqual([
      ["body", "values", "link"],
    ]);
  });
});
