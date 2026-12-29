import { z } from "zod";

/**
 * The closed vocabulary of plugin permissions (ADR 0034). There are no
 * wildcards: anything a manifest does not declare is denied.
 */
export const PERMISSIONS = [
  "content:read",
  "content:write",
  "content:define",
  "media:read",
  "media:write",
  "tables",
  "settings",
  "api:routes",
  "forms:public",
  "webhooks:incoming",
  "http:fetch",
  "jobs",
  "mail:send",
  "render:head",
  "render:csp",
  "redirects",
  "admin:ui",
  "cache:visitor",
] as const;

export const PermissionSchema = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof PermissionSchema>;
