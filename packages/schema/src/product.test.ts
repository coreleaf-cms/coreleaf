import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "./product.ts";

describe("PRODUCT_NAME", () => {
  it("is a non-empty display name", () => {
    expect(PRODUCT_NAME.trim()).not.toBe("");
  });
});
