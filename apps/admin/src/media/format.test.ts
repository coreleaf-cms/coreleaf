import { formatNumber } from "@coreleaf/admin-ui";
import { describe, expect, it } from "vitest";
import { formatBytes } from "./format.ts";

describe("formatBytes", () => {
  const number = (value: number, options?: Intl.NumberFormatOptions) =>
    formatNumber("en", value, options);

  it("picks the unit by size", () => {
    expect(formatBytes(512, number)).toBe("512 byte");
    expect(formatBytes(1536, number)).toBe("1.5 kB");
    expect(formatBytes(20_000_000, number)).toBe("20 MB");
  });
});
