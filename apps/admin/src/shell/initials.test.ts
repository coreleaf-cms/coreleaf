import { describe, expect, it } from "vitest";
import { initialsOf } from "./initials.ts";

describe("initialsOf", () => {
  it("takes the first letters of the first and last words", () => {
    expect(initialsOf("Ada Lovelace")).toBe("AL");
    expect(initialsOf("  maría  josé de la cruz ")).toBe("MC");
  });

  it("takes a single word's first two letters, and keeps letters whole", () => {
    expect(initialsOf("admin")).toBe("AD");
    expect(initialsOf("Ñandú")).toBe("ÑA");
    expect(initialsOf("")).toBe("");
  });
});
