import { describe, expect, it } from "vitest";
import { dropIndex, moved, placementOf } from "./reorder.tsx";

describe("reordering by hand", () => {
  const ids = ["a", "b", "c", "d"];

  it("names the neighbour the moved item lands next to", () => {
    // Up: before the item now at the new index.
    expect(placementOf(ids, 3, 1)).toEqual({ before: "b" });
    expect(moved(ids, 3, 1)).toEqual(["a", "d", "b", "c"]);
    // Down: after it.
    expect(placementOf(ids, 0, 2)).toEqual({ after: "c" });
    expect(moved(ids, 0, 2)).toEqual(["b", "c", "a", "d"]);
    // To either end.
    expect(placementOf(ids, 2, 0)).toEqual({ before: "a" });
    expect(placementOf(ids, 1, 3)).toEqual({ after: "d" });
    // Nowhere, or out of the list.
    expect(placementOf(ids, 2, 2)).toBeNull();
    expect(placementOf(ids, 0, 9)).toBeNull();
  });

  it("drops where the pointer is, measured on the order the drag started with", () => {
    const middles = [10, 30, 50, 70];
    expect(dropIndex(middles, 0, 5)).toBe(0);
    expect(dropIndex(middles, 0, 40)).toBe(1);
    expect(dropIndex(middles, 0, 99)).toBe(3);
    expect(dropIndex(middles, 3, 0)).toBe(0);
    expect(dropIndex(middles, 3, 45)).toBe(2);
    // Over its own place it stays.
    expect(dropIndex(middles, 1, 31)).toBe(1);
  });
});
