import { describe, expect, it } from "vitest";
import {
  BUILT_IN_CAPABILITIES,
  BuiltInCapabilitySchema,
  CapabilityDefinitionSchema,
  CapabilitySchema,
  isBuiltInCapability,
  PluginCapabilitySchema,
  ROLES,
  RoleSchema,
  unscopedCapability,
} from "./capability.ts";

describe("CapabilitySchema", () => {
  it.each(BUILT_IN_CAPABILITIES)("accepts the built-in %s", (capability) => {
    expect(CapabilitySchema.safeParse(capability).success).toBe(true);
  });

  it.each(["content:edit:products", "content:publish:product-categories", "seo:edit_meta"])(
    "accepts %s",
    (capability) => {
      expect(CapabilitySchema.safeParse(capability).success).toBe(true);
    },
  );

  it.each(["content", "Content:edit", "content:", "content:edit:", "content:edit:a:b", "a b:c"])(
    "rejects %j",
    (capability) => {
      expect(CapabilitySchema.safeParse(capability).success).toBe(false);
    },
  );

  it("has no duplicated built-in capabilities", () => {
    expect(new Set(BUILT_IN_CAPABILITIES).size).toBe(BUILT_IN_CAPABILITIES.length);
  });
});

describe("RoleSchema", () => {
  it("has the four phase 1 roles and the member (ADR 0009)", () => {
    expect(ROLES).toEqual(["admin", "editor", "author", "contributor", "member"]);
    expect(RoleSchema.safeParse("subscriber").success).toBe(false);
  });
});

describe("built-in capabilities", () => {
  it("are a closed list of nineteen", () => {
    expect(BUILT_IN_CAPABILITIES).toHaveLength(19);
    expect(BUILT_IN_CAPABILITIES).toContain("plugins:install");
    expect(BUILT_IN_CAPABILITIES).toContain("theme:manage");
    expect(BUILT_IN_CAPABILITIES).toContain("menus:manage");
    expect(BuiltInCapabilitySchema.safeParse("content:edit").success).toBe(true);
    expect(BuiltInCapabilitySchema.safeParse("content:approve").success).toBe(false);
  });

  it.each([
    ["content:edit", true],
    ["content:edit:products", true],
    ["content:approve", false],
    ["seo:edit_meta", false],
    ["not a capability", false],
  ])("isBuiltInCapability(%s) is %s", (capability, expected) => {
    expect(isBuiltInCapability(capability)).toBe(expected);
  });

  it("removes the scope", () => {
    expect(unscopedCapability("content:edit:products")).toBe("content:edit");
    expect(unscopedCapability("content:edit")).toBe("content:edit");
  });
});

describe("plugin capabilities", () => {
  it.each(["seo:edit_meta", "forms:view_submissions"])("accepts %s", (capability) => {
    expect(PluginCapabilitySchema.safeParse(capability).success).toBe(true);
  });

  it.each([
    ["a built-in domain", "content:approve"],
    ["another built-in domain", "users:invite"],
    ["a scope", "seo:edit_meta:posts"],
    ["an invalid name", "SEO:edit"],
  ])("rejects %s", (_label, capability) => {
    expect(PluginCapabilitySchema.safeParse(capability).success).toBe(false);
  });

  it("validates a capability definition", () => {
    const parsed = CapabilityDefinitionSchema.parse({
      name: "forms:view_submissions",
      description: "See the messages sent through forms",
      defaultRoles: ["editor"],
    });
    expect(parsed.defaultRoles).toEqual(["editor"]);
    expect(
      CapabilityDefinitionSchema.safeParse({ ...parsed, defaultRoles: ["owner"] }).success,
    ).toBe(false);
    expect(CapabilityDefinitionSchema.safeParse({ ...parsed, description: "" }).success).toBe(
      false,
    );
  });
});
