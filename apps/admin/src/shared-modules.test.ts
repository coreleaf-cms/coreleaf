import { ADMIN_SHARED_MODULES } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { SHARED_MODULES } from "../shared-modules.ts";

describe("the admin's shared modules (ADR 0037)", () => {
  it("are the names a plugin's admin modules may import", () => {
    expect([...SHARED_MODULES]).toEqual([...ADMIN_SHARED_MODULES]);
  });
});
