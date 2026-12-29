import { z } from "zod";

/**
 * User capabilities (ADR 0009): `domain:action`, with an optional scope
 * segment reserved for later (`content:edit:products`). Unscoped means
 * "in every collection".
 */
export const CapabilitySchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9]*:[a-z][a-z_]*(?::[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/,
    "Invalid capability: use domain:action or domain:action:scope",
  );
export type Capability = z.infer<typeof CapabilitySchema>;

/** The four phase 1 roles; which capabilities each one has is defined in `@coreleaf/core`. */
export const ROLES = ["admin", "editor", "author", "contributor", "member"] as const;
export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

/**
 * Closed list of built-in capabilities (ADR 0009). Plugins extend the set with
 * capabilities of their own domains, never by adding to these domains.
 */
export const BUILT_IN_CAPABILITIES = [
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
  "collections:manage",
  "settings:manage",
  "config:manage",
  "users:manage",
  /** The active theme and its tokens (ADR 0030). */
  "theme:manage",
  /** Menus and their locations (ADR 0031). */
  "menus:manage",
  /** Activating, deactivating, approving and uninstalling plugins (ADR 0033); admin only. */
  "plugins:manage",
  /** Uploading themes and plugins as zips (ADR 0044); admin only, and off with `allowUploads: false`. */
  "plugins:install",
] as const;

export const BuiltInCapabilitySchema = z.enum(BUILT_IN_CAPABILITIES);
export type BuiltInCapability = z.infer<typeof BuiltInCapabilitySchema>;

/** Domains owned by the core; plugin capabilities cannot use them. */
export const BUILT_IN_CAPABILITY_DOMAINS = [
  ...new Set(BUILT_IN_CAPABILITIES.map((c) => c.split(":")[0] ?? "")),
];

function domainOf(capability: string): string {
  return capability.split(":")[0] ?? "";
}

/** `content:edit:products` → `content:edit`; unscoped names are returned as is. */
export function unscopedCapability(capability: Capability): Capability {
  return capability.split(":").slice(0, 2).join(":");
}

/** A built-in capability, optionally scoped to a collection (`content:edit:products`). */
export function isBuiltInCapability(capability: string): boolean {
  const parsed = CapabilitySchema.safeParse(capability);
  return (
    parsed.success &&
    (BUILT_IN_CAPABILITIES as readonly string[]).includes(unscopedCapability(parsed.data))
  );
}

/**
 * Name of a capability registered by a plugin: unscoped, in a domain that is
 * not a built-in one (`seo:edit_meta`, `forms:view_submissions`).
 */
export const PluginCapabilitySchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*:[a-z][a-z_]*$/, "Invalid capability: use domain:action")
  .refine((c) => !BUILT_IN_CAPABILITY_DOMAINS.includes(domainOf(c)), {
    message: "Plugins cannot add capabilities to a built-in domain",
  });

/** What a plugin registers (phase 4); the registry itself lives in `@coreleaf/core`. */
export const CapabilityDefinitionSchema = z.strictObject({
  name: PluginCapabilitySchema,
  description: z.string().min(1),
  /** Roles that receive it by default; `admin` always does. */
  defaultRoles: z.array(RoleSchema).default([]),
});
export type CapabilityDefinitionInput = z.input<typeof CapabilityDefinitionSchema>;
export type CapabilityDefinition = z.output<typeof CapabilityDefinitionSchema>;
