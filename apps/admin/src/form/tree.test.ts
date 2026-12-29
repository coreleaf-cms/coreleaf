import { describe, expect, it } from "vitest";
import { buildTree, flatten, parentChoices, subtreeIds, type TreeEntry } from "./tree.ts";

const entry = (
  id: string,
  parent: string | null,
  position: number | null,
  createdAt = "2026-01-01",
): TreeEntry => ({
  id,
  parent,
  position,
  createdAt,
});

const ENTRIES = [
  entry("about", null, 1),
  entry("home", null, 0),
  entry("team", "about", null, "2026-01-03"),
  entry("history", "about", null, "2026-01-02"),
  entry("jobs", "team", 0),
  entry("orphan", "in-the-trash", 0),
];

describe("buildTree", () => {
  it("orders siblings by position, then creation, like the server", () => {
    const ids = flatten(buildTree(ENTRIES)).map(({ entry, depth }) => `${depth}:${entry.id}`);
    expect(ids).toEqual(["0:home", "0:orphan", "0:about", "1:history", "1:team", "2:jobs"]);
  });

  it("shows at the top an entry whose parent is not loaded", () => {
    expect(buildTree(ENTRIES).map((node) => node.entry.id)).toContain("orphan");
  });
});

describe("parentChoices", () => {
  it("leaves out the entry and its descendants", () => {
    const roots = buildTree(ENTRIES);
    expect([...subtreeIds(roots, "about")].sort()).toEqual(["about", "history", "jobs", "team"]);
    expect(parentChoices(roots, "about").map(({ entry }) => entry.id)).toEqual(["home", "orphan"]);
    expect(parentChoices(roots, "jobs").map(({ entry }) => entry.id)).toEqual([
      "home",
      "orphan",
      "about",
      "history",
      "team",
    ]);
  });
});
