import { describe, expect, it } from "vitest";
import { mergeByField, sameValue } from "./merge.ts";

const keys = ["title", "price", "body", "rooms", "slug"];
const doc = (text: string) => ({
  type: "doc",
  version: 1,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const base = {
  title: "Flat",
  price: "100.00",
  body: doc("Bright"),
  rooms: [{ name: "Kitchen" }, { name: "Bath" }],
  slug: "flat",
};

describe("a merge by field", () => {
  it("puts my changes on top of theirs when we changed different fields", () => {
    const mine = { ...base, title: "Bright flat" };
    const theirs = { ...base, price: "95.00", body: doc("Quiet") };
    const merge = mergeByField(keys, base, mine, theirs);
    expect(merge).toMatchObject({ mine: ["title"], theirs: ["price", "body"], overlap: [] });
    expect(merge.merged).toEqual({ ...theirs, title: "Bright flat" });
  });

  it("refuses when we both changed the same field to different values", () => {
    const merge = mergeByField(
      keys,
      base,
      { ...base, title: "Mine" },
      { ...base, title: "Theirs", price: "1.00" },
    );
    expect(merge.overlap).toEqual(["title"]);
  });

  it("is not a conflict when we both made the same change", () => {
    const same = { ...base, title: "Same" };
    expect(mergeByField(keys, base, same, same).overlap).toEqual([]);
  });

  it("counts a rich text document or a multiple group as one field", () => {
    const mine = { ...base, rooms: [{ name: "Kitchen" }, { name: "Bathroom" }] };
    const theirs = { ...base, rooms: [{ name: "Big kitchen" }, { name: "Bath" }] };
    expect(mergeByField(keys, base, mine, theirs).overlap).toEqual(["rooms"]);
    const body = mergeByField(
      keys,
      base,
      { ...base, body: doc("Mine") },
      { ...base, body: doc("Theirs") },
    );
    expect(body.overlap).toEqual(["body"]);
  });

  it("compares values as JSON: key order does not matter, and absent is null", () => {
    expect(sameValue({ a: 1, b: [1, { c: null }] }, { b: [1, {}], a: 1 })).toBe(true);
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue("1", 1)).toBe(false);
    const merge = mergeByField(["title"], {}, { title: null }, { title: "New" });
    expect(merge).toMatchObject({ mine: [], theirs: ["title"], merged: { title: "New" } });
  });
});
