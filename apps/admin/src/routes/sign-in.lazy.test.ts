import { describe, expect, it } from "vitest";
import { safeRedirect } from "./sign-in.lazy.tsx";

describe("safeRedirect", () => {
  it("keeps paths of the admin", () => {
    expect(safeRedirect("/settings")).toBe("/settings");
    expect(safeRedirect("/content?page=2")).toBe("/content?page=2");
  });

  it("goes to the dashboard for anything that could leave the admin", () => {
    for (const redirect of [
      undefined,
      "",
      "settings",
      "//evil.example",
      "https://evil.example",
      "/\\evil.example",
    ]) {
      expect(safeRedirect(redirect), String(redirect)).toBe("/");
    }
  });
});
