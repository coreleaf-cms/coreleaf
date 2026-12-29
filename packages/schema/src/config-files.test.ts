import { describe, expect, it } from "vitest";
import {
  CollectionFileSchema,
  formatConfigFile,
  isConfigFile,
  isSecretRef,
  SecretRefSchema,
  SettingsFileSchema,
  TaxonomyFileSchema,
} from "./config-files.ts";

const notes = {
  fields: [{ type: "text", label: "Title", name: "title" }],
  labels: { plural: "Notes", singular: "Note" },
  slug: "notes",
};

describe("config files", () => {
  it("writes keys in the order of the contract, with defaults explicit", () => {
    const file = CollectionFileSchema.parse({ formatVersion: 1, collection: notes });
    expect(Object.keys(file)).toEqual(["formatVersion", "collection"]);
    expect(Object.keys(file.collection).slice(0, 3)).toEqual(["slug", "labels", "fields"]);
    expect(Object.keys(file.collection.labels)).toEqual(["singular", "plural"]);
    const text = formatConfigFile(file);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).not.toContain("\r");
    expect(text).toContain('\n  "formatVersion": 1,\n');
    // Parsing the written file again gives the same bytes.
    expect(formatConfigFile(CollectionFileSchema.parse(JSON.parse(text)))).toBe(text);
  });

  it.each([
    ["an unknown formatVersion", { formatVersion: 2, collection: notes }],
    ["no formatVersion", { collection: notes }],
    ["an extra key", { formatVersion: 1, collection: notes, notes: "" }],
    ["an invalid collection", { formatVersion: 1, collection: { ...notes, slug: "Bad" } }],
  ])("rejects %s", (_label, input) => {
    expect(CollectionFileSchema.safeParse(input).success).toBe(false);
  });

  it("validates taxonomy and settings files", () => {
    expect(
      TaxonomyFileSchema.safeParse({
        formatVersion: 1,
        taxonomy: { slug: "genres", labels: { singular: "Genre", plural: "Genres" } },
      }).success,
    ).toBe(true);
    expect(
      SettingsFileSchema.safeParse({ formatVersion: 1, settings: { defaultLocale: "en" } }).success,
    ).toBe(true);
  });

  it("recognizes secret references and config files", () => {
    expect(isSecretRef({ $env: "SMTP_PASSWORD" })).toBe(true);
    expect(isSecretRef({ $env: "smtp" })).toBe(false);
    expect(isSecretRef({ $env: "SMTP", value: "x" })).toBe(false);
    expect(SecretRefSchema.safeParse("SMTP").success).toBe(false);
    expect(isConfigFile({ formatVersion: 1 })).toBe(true);
    expect(isConfigFile({ formatVersion: 2 })).toBe(false);
    expect(isConfigFile([])).toBe(false);
    expect(isConfigFile(null)).toBe(false);
  });
});
