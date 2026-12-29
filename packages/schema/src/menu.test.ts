import { describe, expect, it } from "vitest";
import {
  CreateMenuInputSchema,
  MENU_LIMITS,
  MenuItemsInputSchema,
  UpdateMenuInputSchema,
} from "./menu.ts";

const ENTRY = "0190a3c4-0000-7000-8000-000000000001";

const issuesOf = (input: unknown) => {
  const result = MenuItemsInputSchema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({
        path: issue.path,
        code: (issue as { params?: { code?: string } }).params?.code ?? issue.code,
      }));
};

describe("menus", () => {
  it("accept every kind of item, one level deep, with new and existing items", () => {
    const parsed = UpdateMenuInputSchema.parse({
      name: " Main ",
      expectedVersion: 3,
      items: [
        { id: "a", target: { kind: "entry", entryId: ENTRY } },
        { key: "new-1", parent: "a", label: "News", target: { kind: "term", termId: ENTRY } },
        { key: "new-2", target: { kind: "archive", collection: "posts" } },
        {
          key: "new-3",
          parent: "new-2",
          label: "Shop",
          target: { kind: "url", url: "https://example.com/shop" },
        },
      ],
    });
    expect(parsed.name).toBe("Main");
    expect(parsed.items.map((item) => [item.parent, item.label])).toEqual([
      [null, ""],
      ["a", "News"],
      [null, ""],
      ["new-2", "Shop"],
    ]);
    expect(CreateMenuInputSchema.parse({ name: "Footer" }).items).toEqual([]);
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java&#115;cript:alert(1)",
    "data:text/html,hi",
    "//evil.example",
  ])("refuse the custom URL %s", (url) => {
    expect(issuesOf([{ key: "k", label: "X", target: { kind: "url", url } }])).toEqual([
      { path: [0, "target", "url"], code: "invalid_link" },
    ]);
  });

  it("need a label for a custom URL, and keep labels and URLs within their limits", () => {
    expect(issuesOf([{ key: "k", target: { kind: "url", url: "/about" } }])).toEqual([
      { path: [0, "label"], code: "required" },
    ]);
    const long = "x".repeat(MENU_LIMITS.label + 1);
    expect(
      issuesOf([{ key: "k", label: long, target: { kind: "archive", collection: "posts" } }]),
    ).toEqual([{ path: [0, "label"], code: "too_big" }]);
    const url = `https://example.com/${"a".repeat(MENU_LIMITS.url)}`;
    expect(issuesOf([{ key: "k", label: "X", target: { kind: "url", url } }])).toEqual([
      { path: [0, "target", "url"], code: "too_big" },
    ]);
  });

  it(`hold at most ${MENU_LIMITS.items} items`, () => {
    const item = (i: number) => ({ key: `k${i}`, label: "X", target: { kind: "url", url: "/" } });
    expect(issuesOf(Array.from({ length: MENU_LIMITS.items }, (_, i) => item(i)))).toEqual([]);
    expect(issuesOf(Array.from({ length: MENU_LIMITS.items + 1 }, (_, i) => item(i)))).toEqual([
      { path: [], code: "too_big" },
    ]);
  });

  it("refuse an item given twice, a parent not in the list, and a second level", () => {
    const target = { kind: "archive", collection: "posts" };
    expect(
      issuesOf([
        { id: "a", target },
        { id: "a", target },
        { key: "b", parent: "missing", target },
        { key: "c", parent: "d", target },
        { key: "d", parent: "a", target },
        { key: "e", parent: "e", target },
      ]),
    ).toEqual([
      { path: [1, "id"], code: "duplicate" },
      { path: [2, "parent"], code: "not_found" },
      { path: [3, "parent"], code: "menu_too_deep" },
      { path: [5, "parent"], code: "menu_too_deep" },
    ]);
  });

  it("refuse an item with both an id and a key, or neither", () => {
    const target = { kind: "archive", collection: "posts" };
    expect(issuesOf([{ id: "a", key: "a", target }])).toHaveLength(1);
    expect(issuesOf([{ target }])).toHaveLength(1);
  });
});
