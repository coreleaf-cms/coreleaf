import { describe, expect, it } from "vitest";
import { foldForSearch } from "./search.ts";

describe("foldForSearch", () => {
  it("removes accents and case", () => {
    expect(foldForSearch("José")).toBe("jose");
    expect(foldForSearch("JOSÉ")).toBe(foldForSearch("jose"));
    expect(foldForSearch("á Á à â ä")).toBe("a a a a a");
  });

  it("folds ñ, ü and ç to their base letters", () => {
    expect(foldForSearch("Niño")).toBe("nino");
    expect(foldForSearch("ÑANDÚ")).toBe("nandu");
    expect(foldForSearch("Pingüino")).toBe("pinguino");
    expect(foldForSearch("Façade")).toBe("facade");
    expect(foldForSearch("Ç")).toBe("c");
  });

  it("folds text already composed and text already decomposed alike", () => {
    expect(foldForSearch("e\u0301")).toBe(foldForSearch("\u00e9"));
  });

  it("trims and collapses white space", () => {
    expect(foldForSearch("  Café \t con   leche\n")).toBe("cafe con leche");
  });

  it("keeps the LIKE wildcards and the escape character", () => {
    expect(foldForSearch("50% _off_ C:\\Path")).toBe("50% _off_ c:\\path");
  });

  it("leaves letters that do not decompose as they are", () => {
    expect(foldForSearch("Øresund")).toBe("øresund");
  });
});
