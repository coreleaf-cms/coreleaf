import type { FieldInput } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import {
  buildFields,
  declaredChanges,
  draftFields,
  nameFromLabel,
  newField,
  newOption,
  slugFromLabel,
  withLabel,
  withName,
  withOptionLabel,
  withoutOption,
  withRemovedOptionTarget,
} from "./draft.ts";

const stored: FieldInput[] = [
  { name: "title", label: "Title", type: "text", required: true, admin: { multiline: true } },
  {
    name: "size",
    label: "Size",
    type: "select",
    options: [
      { value: "s", label: "Small" },
      { value: "m", label: "Medium" },
    ],
  },
  {
    name: "seo",
    label: "SEO",
    type: "group",
    fields: [{ name: "summary", label: "Summary", type: "text" }],
  },
];

describe("definition drafts", () => {
  it("makes identifiers from labels", () => {
    expect(nameFromLabel("Fecha de publicación")).toBe("fechaDePublicacion");
    expect(nameFromLabel("  2nd   price! ")).toBe("field2ndPrice");
    expect(nameFromLabel("")).toBe("");
    expect(slugFromLabel("Eventos y talleres")).toBe("eventos-y-talleres");
    expect(slugFromLabel("2026 news")).toBe("");
  });

  it("gives back the stored fields unchanged, with nothing declared", () => {
    const drafts = draftFields(stored);
    expect(buildFields(drafts)).toEqual(stored);
    expect(declaredChanges(drafts)).toEqual({ renames: [], optionChanges: [] });
  });

  it("lets a new field's name follow its label until it is edited", () => {
    let field = withLabel(newField("text"), "Ticket price");
    expect(field.field.name).toBe("ticketPrice");
    field = withName(field, "price");
    expect(withLabel(field, "Entry price").field.name).toBe("price");
    // A new field is no rename.
    expect(declaredChanges([field])).toEqual({ renames: [], optionChanges: [] });
  });

  it("never renames a stored field when its label changes", () => {
    const [title] = draftFields(stored);
    if (title === undefined) throw new Error("no field");
    expect(withLabel(title, "Headline").field.name).toBe("title");
  });

  it("declares renames of fields and subfields by their paths", () => {
    const [title, size, seo] = draftFields(stored);
    if (title === undefined || size === undefined || seo === undefined) throw new Error("fields");
    const summary = seo.subfields[0];
    if (summary === undefined) throw new Error("subfield");
    const renamedSeo = { ...withName(seo, "meta"), subfields: [withName(summary, "excerpt")] };
    expect(declaredChanges([withName(title, "headline"), size, renamedSeo]).renames).toEqual([
      { from: "title", to: "headline" },
      { from: "seo", to: "meta" },
      { from: "seo.summary", to: "meta.excerpt" },
    ]);
  });

  it("declares option value changes and the targets of removed options", () => {
    const size = draftFields(stored)[1];
    if (size === undefined) throw new Error("field");
    const [small, medium] = size.options;
    if (small === undefined || medium === undefined) throw new Error("options");
    // A label change is cosmetic; a value change is a declared change.
    const relabeled = { ...size, options: [withOptionLabel(small, "Tiny"), medium] };
    expect(declaredChanges([relabeled]).optionChanges).toEqual([]);
    const revalued = { ...size, options: [{ ...small, value: "small" }, medium] };
    expect(declaredChanges([revalued]).optionChanges).toEqual([
      { field: "size", from: "s", to: "small" },
    ]);

    const removed = withoutOption(size, medium.key);
    expect(buildFields([removed])[0]).toMatchObject({ options: [{ value: "s", label: "Small" }] });
    // Undecided until the dry run shows the option in use.
    expect(declaredChanges([removed]).optionChanges).toEqual([]);
    expect(declaredChanges([withRemovedOptionTarget(removed, "m", "s")]).optionChanges).toEqual([
      { field: "size", from: "m", to: "s" },
    ]);
    expect(declaredChanges([withRemovedOptionTarget(removed, "m", null)]).optionChanges).toEqual([
      { field: "size", from: "m", to: null },
    ]);
    // A new option removed again leaves nothing behind.
    const added = { ...size, options: [...size.options, newOption("Large")] };
    const extra = added.options[2];
    if (extra === undefined) throw new Error("option");
    expect(extra.value).toBe("large");
    expect(withoutOption(added, extra.key).removedOptions).toEqual([]);
  });
});
