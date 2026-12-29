import { BUILT_IN_CAPABILITIES } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import {
  ANONYMOUS_ACTOR,
  createCapabilityRegistry,
  ForbiddenError,
  SYSTEM_ACTOR,
  UnauthenticatedError,
  userActor,
} from "./access.ts";
import { ConflictError, ValidationError } from "./errors.ts";

describe("capability registry", () => {
  it("gives each built-in role its capabilities (ADR 0009)", () => {
    const registry = createCapabilityRegistry();
    expect(registry.capabilitiesOf("admin")).toEqual([...BUILT_IN_CAPABILITIES]);
    expect(registry.capabilitiesOf("editor")).toEqual([
      "content:create",
      "content:edit",
      "content:edit_others",
      "content:publish",
      "content:delete",
      "content:delete_others",
      "content:read_private",
      "media:upload",
      "media:edit_others",
      "terms:manage",
      "singletons:edit",
      "menus:manage",
    ]);
    expect(registry.capabilitiesOf("author")).toEqual([
      "content:create",
      "content:edit",
      "content:publish",
      "content:delete",
      "media:upload",
    ]);
    expect(registry.capabilitiesOf("contributor")).toEqual([
      "content:create",
      "content:edit",
      "content:delete",
    ]);
  });

  it("checks actors, including scoped names", () => {
    const registry = createCapabilityRegistry();
    const author = userActor("u1", "author");
    expect(registry.can(author, "content:publish")).toBe(true);
    expect(registry.can(author, "content:publish:products")).toBe(true);
    expect(registry.can(author, "content:edit_others")).toBe(false);
    expect(registry.can(SYSTEM_ACTOR, "users:manage")).toBe(true);
    expect(registry.can(ANONYMOUS_ACTOR, "content:create")).toBe(false);
    expect(registry.can({ type: "user", id: "u2", role: "root" as never }, "content:edit")).toBe(
      false,
    );
    expect(() => registry.require(ANONYMOUS_ACTOR, "content:create")).toThrow(UnauthenticatedError);
    const error = (() => {
      try {
        registry.require(author, "users:manage", "manage users");
      } catch (e) {
        return e;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({
      code: "forbidden",
      capability: "users:manage",
      message: 'Missing capability "users:manage" to manage users',
    });
  });

  it("registers plugin capabilities for admin and their default roles", () => {
    const registry = createCapabilityRegistry();
    registry.register(
      { name: "seo:edit_meta", description: "Edit SEO metadata", defaultRoles: ["editor"] },
      "seo",
    );
    expect(registry.can(userActor("u", "admin"), "seo:edit_meta")).toBe(true);
    expect(registry.can(userActor("u", "editor"), "seo:edit_meta")).toBe(true);
    expect(registry.can(userActor("u", "author"), "seo:edit_meta")).toBe(false);
    expect(registry.definitions()).toMatchObject([{ name: "seo:edit_meta", owner: "seo" }]);
    expect(() =>
      registry.register({ name: "seo:edit_meta", description: "Again" }, "other"),
    ).toThrow(ConflictError);
    expect(() =>
      registry.register({ name: "content:approve", description: "Built-in domain" }, "x"),
    ).toThrow(ValidationError);
  });

  it("freezes actors", () => {
    const actor = userActor("u", "contributor");
    expect(Object.isFrozen(actor)).toBe(true);
    expect(() => {
      (actor as { role: string }).role = "admin";
    }).toThrow(TypeError);
    expect(Object.isFrozen(SYSTEM_ACTOR) && Object.isFrozen(ANONYMOUS_ACTOR)).toBe(true);
  });
});
