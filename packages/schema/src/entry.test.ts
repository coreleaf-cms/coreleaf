import { describe, expect, it } from "vitest";
import {
  ENTRY_STATUSES,
  EntryStatusSchema,
  isReservedPath,
  RESERVED_ENTRY_SLUGS,
  validationModeFor,
} from "./entry.ts";

describe("EntryStatusSchema", () => {
  it("has the five statuses", () => {
    expect(ENTRY_STATUSES).toEqual(["draft", "review", "scheduled", "published", "archived"]);
  });

  it.each(["trash", "deleted", "Draft", ""])("rejects %j", (status) => {
    expect(EntryStatusSchema.safeParse(status).success).toBe(false);
  });
});

describe("validationModeFor", () => {
  it.each([
    ["draft", "draft"],
    ["review", "draft"],
    ["archived", "draft"],
    ["scheduled", "publish"],
    ["published", "publish"],
  ] as const)("%s → %s", (status, mode) => {
    expect(validationModeFor(status)).toBe(mode);
  });
});

describe("isReservedPath", () => {
  it("matches paths whose first segment is a system prefix", () => {
    for (const path of ["/media", "/media/x.png", "/api/collections", "/admin/", "/assets/a.css"]) {
      expect(isReservedPath(path)).toBe(true);
    }
    for (const path of ["/", "/mediaroom", "/blog/media", "/about"]) {
      expect(isReservedPath(path)).toBe(false);
    }
    expect(RESERVED_ENTRY_SLUGS).toContain("media");
  });
});
