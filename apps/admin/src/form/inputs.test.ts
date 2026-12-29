import { describe, expect, it } from "vitest";
import { isoToLocalInput, localInputToIso } from "./dates.ts";
import { decimalSeparator, formatNumberValue, parseNumberText } from "./numbers.ts";

describe("numbers typed in a text input", () => {
  it("keep exact decimals as text, with their trailing zeros", () => {
    expect(parseNumberText("199.90", "en", true)).toBe("199.90");
    expect(parseNumberText("199,90", "es", true)).toBe("199.90");
    expect(parseNumberText("-0.5", "es", true)).toBe("-0.5");
    expect(parseNumberText("  ", "en", true)).toBeNull();
  });

  it("read the comma only where the language uses it, and no thousands separators", () => {
    expect(decimalSeparator("es")).toBe(",");
    expect(parseNumberText("199,90", "en", true)).toBe("199,90");
    expect(parseNumberText("1.000,50", "es", true)).toBe("1.000,50");
    expect(parseNumberText("1,000", "en", false)).toBe("1,000");
  });

  it("give other numbers as numbers, and keep what cannot be read", () => {
    expect(parseNumberText("42", "en", false)).toBe(42);
    expect(parseNumberText("2,5", "es", false)).toBe(2.5);
    expect(parseNumberText("abc", "en", false)).toBe("abc");
  });

  it("show stored numbers with the language's separator", () => {
    expect(formatNumberValue("199.90", "es")).toBe("199,90");
    expect(formatNumberValue(2.5, "en")).toBe("2.5");
    expect(formatNumberValue(null, "en")).toBe("");
  });
});

describe("dates and times", () => {
  it("are shown in the browser's zone and sent in UTC", () => {
    const iso = "2026-12-05T15:30:00.000Z";
    const local = isoToLocalInput(iso);
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(localInputToIso(local)).toBe(iso);
    expect(localInputToIso("")).toBeNull();
    expect(isoToLocalInput(null)).toBe("");
  });
});
