import { describe, expect, it } from "vitest";
import { termRows, withDescendants } from "./term-tree.ts";

const term = (
  id: string,
  name: string,
  parent: string | null = null,
  position: number | null = null,
) => ({
  id,
  name,
  parent,
  position,
});

describe("term tree", () => {
  const terms = [
    term("b", "Bread"),
    term("c", "Cakes"),
    term("s", "Sourdough", "b"),
    term("r", "Rye", "s"),
    term("a", "Anise", "b"),
    term("o", "Orphan", "missing"),
  ];

  it("puts children under their parent, by name", () => {
    expect(termRows(terms).map(({ term, depth }) => `${depth}:${term.name}`)).toEqual([
      "0:Bread",
      "1:Anise",
      "1:Sourdough",
      "2:Rye",
      "0:Cakes",
      "0:Orphan",
    ]);
  });

  it("orders by position first", () => {
    const rows = termRows([term("x", "Zeta", null, 1), term("y", "Alpha", null, 2)]);
    expect(rows.map(({ term }) => term.name)).toEqual(["Zeta", "Alpha"]);
  });

  it("finds a term and everything under it", () => {
    expect([...withDescendants(terms, "b")].sort()).toEqual(["a", "b", "r", "s"]);
    expect([...withDescendants(terms, "c")]).toEqual(["c"]);
  });
});
