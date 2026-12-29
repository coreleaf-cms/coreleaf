import { CollectionSchema, type FieldInput } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { renamesFromCode } from "./renames.ts";

const fields = (...input: FieldInput[]) =>
  CollectionSchema.parse({ slug: "items", labels: { singular: "I", plural: "Is" }, fields: input })
    .fields;

const text = (name: string, renamedFrom?: string): FieldInput => ({
  name,
  label: name,
  type: "text",
  ...(renamedFrom === undefined ? {} : { renamedFrom }),
});

describe("renamesFromCode", () => {
  it("renames when only the old field exists", () => {
    expect(renamesFromCode(fields(text("title")), fields(text("headline", "title")))).toEqual({
      renames: [{ from: "title", to: "headline" }],
      stale: [],
      conflicts: [],
    });
  });

  it("does nothing, and says so, once the rename is applied", () => {
    const result = renamesFromCode(fields(text("headline")), fields(text("headline", "title")));
    expect(result.renames).toEqual([]);
    expect(result.stale).toEqual([
      '"headline" was already renamed from "title"; renamedFrom can be removed',
    ]);
    expect(
      renamesFromCode(fields(text("other")), fields(text("headline", "title"))).stale,
    ).toHaveLength(1);
  });

  it("refuses when both fields exist", () => {
    const result = renamesFromCode(
      fields(text("title"), text("headline")),
      fields(text("headline", "title")),
    );
    expect(result.renames).toEqual([]);
    expect(result.conflicts[0]).toMatch(/both fields exist/);
  });

  it("renames subfields, inside renamed groups too", () => {
    const seo = (name: string, sub: FieldInput, renamedFrom?: string): FieldInput => ({
      name,
      label: name,
      type: "group",
      fields: [sub as never],
      ...(renamedFrom === undefined ? {} : { renamedFrom }),
    });
    expect(
      renamesFromCode(
        fields(seo("seo", text("description"))),
        fields(seo("meta", text("summary", "description"), "seo")),
      ).renames,
    ).toEqual([
      { from: "seo", to: "meta" },
      { from: "seo.description", to: "meta.summary" },
    ]);
  });

  it("has nothing to rename without a stored definition", () => {
    expect(renamesFromCode(undefined, fields(text("headline", "title")))).toEqual({
      renames: [],
      stale: [],
      conflicts: [],
    });
  });
});
