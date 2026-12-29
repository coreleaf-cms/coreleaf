import { describe, expect, it } from "vitest";
import { HOOK_ERROR_LENGTH, hookErrorText } from "./hook-errors.ts";

describe("hook errors", () => {
  it("keeps short errors as they are", () => {
    expect(hookErrorText("<b>Refused</b>")).toBe("<b>Refused</b>");
  });

  it("cuts long errors to 300 characters, without splitting a character", () => {
    const cut = hookErrorText(`${"é".repeat(250)}${"😀".repeat(100)}`);
    expect(Array.from(cut)).toHaveLength(HOOK_ERROR_LENGTH);
    expect(cut.endsWith("😀…")).toBe(true);
  });
});
