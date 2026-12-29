import {
  BUILT_IN_CAPABILITIES,
  type Capability,
  type CapabilityDefinition,
  type CapabilityDefinitionInput,
  CapabilityDefinitionSchema,
  ROLES,
  type Role,
  unscopedCapability,
} from "@coreleaf/schema";
import { CmsError, ConflictError } from "./errors.ts";
import { parse } from "./values.ts";

/**
 * Who performs an operation (ADR 0009). Every service call takes one, so no
 * entry point skips the capability checks.
 */
export type Actor =
  | Readonly<{ type: "user"; id: string; role: Role }>
  | Readonly<{ type: "anonymous" }>
  | Readonly<{ type: "system" }>;

/** Options every service operation takes. */
export interface AccessOptions {
  actor: Actor;
}

/** A signed-in user. The object is frozen, so a hook cannot change its role. */
export function userActor(id: string, role: Role): Actor {
  return Object.freeze({ type: "user", id, role });
}

/** A visitor without a session: reads published content only. */
export const ANONYMOUS_ACTOR: Actor = Object.freeze({ type: "anonymous" });

/**
 * The CMS itself, with every capability. Only for boot, CLI scripts and tests:
 * HTTP route handlers must act for the session's user (enforced by a test in
 * `apps/server`).
 */
export const SYSTEM_ACTOR: Actor = Object.freeze({ type: "system" });

/** The operation needs a capability the actor does not have. */
export class ForbiddenError extends CmsError {
  readonly capability: string | null;

  constructor(message: string, capability: string | null = null) {
    super("forbidden", message);
    this.capability = capability;
  }
}

/**
 * An admin set the user's password: until the user changes it, only that
 * change and signing out are allowed (D5 of phase 2 task 10).
 */
export class PasswordChangeRequiredError extends CmsError {
  constructor(message = "Change your password to continue: an administrator set it") {
    super("password_change_required", message);
  }
}

/** The operation needs a signed-in user. */
export class UnauthenticatedError extends CmsError {
  constructor(message = "Sign in to do this") {
    super("unauthenticated", message);
  }
}

/** Capabilities of each built-in role (ADR 0009). `admin` has every capability. */
const ROLE_CAPABILITIES: Record<Exclude<Role, "admin">, readonly Capability[]> = {
  editor: [
    ...BUILT_IN_CAPABILITIES.filter((c) => c.startsWith("content:")),
    "media:upload",
    "media:edit_others",
    "terms:manage",
    "singletons:edit",
    "menus:manage",
  ],
  author: ["content:create", "content:edit", "content:publish", "content:delete", "media:upload"],
  contributor: ["content:create", "content:edit", "content:delete"],
  // Signs in to the public site; no capability, no access to the admin (ADR 0009).
  member: [],
};

export interface CapabilityRegistry {
  /**
   * Registers a capability of a plugin (phase 4). `admin` always receives it;
   * `defaultRoles` lists the other roles that do. A name registered twice is
   * a conflict.
   */
  register(definition: CapabilityDefinitionInput, owner: string): CapabilityDefinition;
  /** Removes an owner's capabilities: a plugin that stops running (ADR 0009). */
  unregister(owner: string): void;
  /** Registered plugin capabilities with their owners. */
  definitions(): (CapabilityDefinition & { owner: string })[];
  /** The capabilities of a role, built-in and registered. */
  capabilitiesOf(role: Role): Capability[];
  /**
   * Whether the actor has a capability. A scoped name (`content:edit:posts`)
   * is covered by the unscoped one (`content:edit`).
   */
  can(actor: Actor, capability: Capability): boolean;
  /** Like `can`, but throws `UnauthenticatedError` or `ForbiddenError`. */
  require(actor: Actor, capability: Capability, action?: string): void;
}

export function createCapabilityRegistry(): CapabilityRegistry {
  const registered = new Map<string, CapabilityDefinition & { owner: string }>();

  function capabilitiesOf(role: Role): Capability[] {
    const plugin = [...registered.values()];
    if (role === "admin") return [...BUILT_IN_CAPABILITIES, ...plugin.map((d) => d.name)];
    return [
      ...ROLE_CAPABILITIES[role],
      ...plugin.filter((d) => d.defaultRoles.includes(role)).map((d) => d.name),
    ];
  }

  function can(actor: Actor, capability: Capability): boolean {
    if (actor.type === "system") return true;
    if (actor.type === "anonymous") return false;
    if (!(ROLES as readonly string[]).includes(actor.role)) return false;
    const granted = capabilitiesOf(actor.role);
    return granted.includes(capability) || granted.includes(unscopedCapability(capability));
  }

  return {
    register(input, owner) {
      const definition = parse(CapabilityDefinitionSchema, input);
      const existing = registered.get(definition.name);
      if (existing !== undefined) {
        throw new ConflictError(
          `Capability "${definition.name}" is already registered by "${existing.owner}"`,
        );
      }
      registered.set(definition.name, { ...definition, owner });
      return definition;
    },
    unregister(owner) {
      for (const [name, definition] of registered) {
        if (definition.owner === owner) registered.delete(name);
      }
    },
    definitions: () => [...registered.values()],
    capabilitiesOf,
    can,
    require(actor, capability, action) {
      if (can(actor, capability)) return;
      const what = action === undefined ? "" : ` to ${action}`;
      if (actor.type === "anonymous") throw new UnauthenticatedError(`Sign in${what}`);
      throw new ForbiddenError(`Missing capability "${capability}"${what}`, capability);
    },
  };
}
