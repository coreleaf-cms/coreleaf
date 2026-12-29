import type { Permission } from "@coreleaf/schema";

/** The groups the Plugins screen shows a plugin's permissions in, in this order. */
export const PERMISSION_CATEGORIES = [
  "content",
  "media",
  "data",
  "api",
  "network",
  "email",
  "jobs",
  "site",
  "admin",
] as const;

export type PermissionCategory = (typeof PERMISSION_CATEGORIES)[number];

/** Each permission's group: every one of the closed vocabulary (ADR 0034). */
export const PERMISSION_CATEGORY: Record<Permission, PermissionCategory> = {
  "content:read": "content",
  "content:write": "content",
  "content:define": "content",
  "media:read": "media",
  "media:write": "media",
  tables: "data",
  settings: "data",
  "api:routes": "api",
  "forms:public": "api",
  "webhooks:incoming": "api",
  "http:fetch": "network",
  "mail:send": "email",
  jobs: "jobs",
  "render:head": "site",
  "render:csp": "site",
  redirects: "site",
  "cache:visitor": "site",
  "admin:ui": "admin",
};

/** The groups of some permissions, once each, in the screen's order. */
export function categoriesOf(permissions: readonly Permission[]): PermissionCategory[] {
  const used = new Set(permissions.map((permission) => PERMISSION_CATEGORY[permission]));
  return PERMISSION_CATEGORIES.filter((category) => used.has(category));
}
