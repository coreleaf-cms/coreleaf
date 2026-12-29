import { describe, expect, it } from "vitest";
import { isUuidv7, uuidv7 } from "./uuid.ts";

describe("uuidv7", () => {
  it("produces RFC 9562 version 7 identifiers", () => {
    for (let i = 0; i < 100; i++) expect(isUuidv7(uuidv7())).toBe(true);
  });

  it("encodes the timestamp in the first 48 bits", () => {
    const now = Date.UTC(2026, 11, 4, 12, 0, 0);
    const id = uuidv7(now);
    expect(Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16)).toBe(now);
  });

  it("sorts by creation time", () => {
    const ids = [1, 2, 3, 1000, 1_000_000].map((offset) => uuidv7(Date.UTC(2026, 0, 1) + offset));
    expect([...ids].sort()).toEqual(ids);
  });

  it("does not repeat", () => {
    const ids = new Set(Array.from({ length: 1000 }, () => uuidv7(0)));
    expect(ids.size).toBe(1000);
  });

  it("rejects other UUID versions", () => {
    expect(isUuidv7("0b4cbe3e-9a1e-4d3c-8f5a-3e1f2a3b4c5d")).toBe(false);
  });
});
