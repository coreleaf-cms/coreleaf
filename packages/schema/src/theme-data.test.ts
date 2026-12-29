import { describe, expect, it } from "vitest";
import { createBaseContentRegistry } from "./content.ts";
import {
  isKnownVariable,
  SafeHtmlSchema,
  THEME_NODE_ATTRS,
  ThemeEntrySchema,
  themeNodeSchema,
  variableName,
} from "./theme-data.ts";

describe("The theme data model", () => {
  it("has the attributes of every node of the base registry, and of nothing else", () => {
    const nodes = createBaseContentRegistry()
      .nodeTypes()
      .filter((type) => type !== "text");
    expect(Object.keys(THEME_NODE_ATTRS).sort()).toEqual(nodes.sort());
  });

  it("names every node attribute and entry key in snake_case", () => {
    const keys = [
      ...Object.values(THEME_NODE_ATTRS).flatMap((schema) => Object.keys(schema.shape)),
      ...Object.keys(ThemeEntrySchema.shape),
    ];
    for (const key of keys) expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it("takes only HTML the core rendered as SafeHtml", () => {
    expect(SafeHtmlSchema.safeParse({ html: "<p>x</p>" }).success).toBe(true);
    expect(SafeHtmlSchema.safeParse("<p>x</p>").success).toBe(false);
    expect(SafeHtmlSchema.safeParse(null).success).toBe(false);
  });

  it("gives a core node's override its attributes and its rendered children", () => {
    const heading = themeNodeSchema("heading");
    expect(
      heading.safeParse({ type: "heading", attrs: { level: 2 }, content: { html: "Hi" } }).success,
    ).toBe(true);
    expect(
      heading.safeParse({ type: "heading", attrs: { level: 9 }, content: { html: "Hi" } }).success,
    ).toBe(false);
    expect(
      themeNodeSchema("image").safeParse({
        type: "image",
        attrs: { image: null, alt: "" },
        content: { html: "" },
      }).success,
    ).toBe(true);
  });
});

describe("A template's variables", () => {
  it.each([
    [["site", "name"]],
    [["page", "title"]],
    [["page", "image", "src"]],
    [["page", "fields", "featured_image", "url"]],
    [["page", "terms", "tags", "*", "name"]],
    [["page", "terms", "tags", "size"]],
    [["listing", "items", 0, "title"]],
    [["listing", "items", "first", "url"]],
    [["menus", "header", "*", "children", "*", "label"]],
    [["settings", "footer_text"]],
    [["page", "body"]],
    [["site", "name", "size"]],
  ])("knows %j", (path) => {
    expect(isKnownVariable(path)).toBe(true);
  });

  it.each([
    [["page", "titel"]],
    [["post", "publishedAt"]],
    [["listing", "items", "title"]],
    [["page", "image", "src", "x"]],
    [["listing", "page", "x"]],
    [["user"]],
  ])("does not know %j", (path) => {
    expect(isKnownVariable(path)).toBe(false);
  });

  it("knows the names a template adds, and writes a path as a template does", () => {
    expect(isKnownVariable(["posts", "items", 0], new Set(["posts"]))).toBe(true);
    expect(variableName(["listing", "items", "*", "title"])).toBe("listing.items[*].title");
  });
});
