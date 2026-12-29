import { CapabilitySchema, RoleSchema } from "@coreleaf/schema";
import { z } from "zod";
import { IdParamsSchema } from "../common.ts";
import { defineRoute, json } from "../route.ts";

export const HealthResponseSchema = z.strictObject({ status: z.literal("ok") });

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const MeResponseSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: RoleSchema,
  /** What the user can do; the admin shows only what these allow (ADR 0018). */
  capabilities: z.array(CapabilitySchema),
  /**
   * An admin set the password: until the user changes it, the API answers
   * `password_change_required` to everything but this, the change and signing out.
   */
  mustChangePassword: z.boolean(),
  /**
   * The CMS's version, which the admin shows at the bottom of its sidebar (the
   * redesign's gap 3). Only here, behind a session: no public response names it.
   */
  version: z.string(),
});

export type MeResponse = z.infer<typeof MeResponseSchema>;

/** The site, for any signed-in user: its name, where it is served, and its language. */
export const SiteResponseSchema = z.strictObject({
  /** `null` until it is set. */
  name: z.string().nullable(),
  /** The site's base URL, with no trailing slash; entry routes are relative to it. */
  url: z.url(),
  /** The site's language (its default locale). */
  locale: z.string(),
});

export type SiteResponse = z.infer<typeof SiteResponseSchema>;

export const HookEventsResponseSchema = z.strictObject({
  /** Plugins whose hooks are switched off by the circuit breaker. */
  disabledOwners: z.array(z.string()),
  /** Breaker events, oldest first (the last 100, in memory; ADR 0008). */
  events: z.array(
    z.strictObject({
      type: z.literal("breakerTripped"),
      owner: z.string(),
      at: z.string(),
      failures: z.number().int(),
      lastError: z.string(),
    }),
  ),
});

/**
 * The page cache (ADR 0028): what it holds, against its limit, and its
 * lookups since `since`. `null` when the server runs without one.
 */
export const PageCacheStatusSchema = z.strictObject({
  enabled: z.boolean(),
  entries: z.int().min(0),
  /** The bytes it holds, keys and tag index included, and the most it may hold. */
  bytes: z.int().min(0),
  maxBytes: z.int().min(0),
  hits: z.int().min(0),
  misses: z.int().min(0),
});

export type PageCacheStatus = z.infer<typeof PageCacheStatusSchema>;

export const ClearPageCacheResponseSchema = z.strictObject({
  /** How many pages it held before. */
  cleared: z.int().min(0),
});

export type ClearPageCacheResponse = z.infer<typeof ClearPageCacheResponseSchema>;

/**
 * A plugin's scheduled job (ADR 0041). `running` while a runner holds its
 * lease; `dead` after its last attempt, until an admin retries it.
 */
export const JobSchema = z.strictObject({
  id: z.string(),
  plugin: z.string(),
  name: z.string(),
  status: z.enum(["pending", "running", "dead"]),
  recurring: z.boolean(),
  runAt: z.iso.datetime(),
  attempts: z.int().min(0),
  maxAttempts: z.int().min(1),
  /** Its last failure: one line, trimmed to 300 characters, never a stack. */
  lastError: z.string().max(300).nullable(),
});

export type Job = z.infer<typeof JobSchema>;

export const JobsResponseSchema = z.strictObject({
  /** Dead jobs first, then by when they run; the first 200. */
  items: z.array(JobSchema),
});

export type JobsResponse = z.infer<typeof JobsResponseSchema>;

export const health = defineRoute({
  method: "GET",
  path: "/api/health",
  summary: "Liveness check",
  response: json(HealthResponseSchema),
});

export const me = defineRoute({
  method: "GET",
  path: "/api/me",
  summary: "The signed-in user's own account",
  response: json(MeResponseSchema),
});

export const site = defineRoute({
  method: "GET",
  path: "/api/site",
  summary: "The site's name, base URL and language",
  response: json(SiteResponseSchema),
});

export const hookEvents = defineRoute({
  method: "GET",
  path: "/api/system/hooks",
  summary: "Hooks switched off by the circuit breaker, and its events",
  response: json(HookEventsResponseSchema),
});

export const clearPageCache = defineRoute({
  method: "POST",
  path: "/api/system/cache/clear",
  summary: "Empty the page cache: every page renders again on its next visit",
  response: json(ClearPageCacheResponseSchema),
});

export const listJobs = defineRoute({
  method: "GET",
  path: "/api/system/jobs",
  summary: "Plugins' scheduled jobs: waiting, running and dead",
  response: json(JobsResponseSchema),
});

export const retryJob = defineRoute({
  method: "POST",
  path: "/api/system/jobs/:id/retry",
  summary: "Run a dead job again now, with its attempts counted from zero",
  params: IdParamsSchema,
  response: json(JobSchema),
});

/**
 * The sample content of the site's starter (ADR 0063): whether the site has
 * a content pack, and how its load went.
 */
export const SampleContentResponseSchema = z.strictObject({
  /** The site's folder has a content pack (`content/content.<locale>.json`). */
  available: z.boolean(),
  /** `none` until a load starts; `failed` once a failed load was undone. */
  status: z.enum(["none", "loading", "loaded", "failed", "discarded"]),
  /** Why it failed. */
  error: z.string().nullable(),
  /** Where the pack did not fit the site, when that was why. */
  problems: z.array(
    z.strictObject({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }),
  ),
  /** Why undoing it failed: some of what it made is still there. */
  undoError: z.string().nullable(),
  /** No entries (the trash included), terms nor media: "Retry" needs it. */
  empty: z.boolean(),
});

export type SampleContentResponse = z.infer<typeof SampleContentResponseSchema>;

export const sampleContentStatus = defineRoute({
  method: "GET",
  path: "/api/system/sample-content",
  summary: "The sample content's load: whether the site has one, and how it went",
  response: json(SampleContentResponseSchema),
});

export const retrySampleContent = defineRoute({
  method: "POST",
  path: "/api/system/sample-content/retry",
  summary: "Load the sample content again after a failed load, on a site still empty",
  response: json(SampleContentResponseSchema),
});

export const discardSampleContent = defineRoute({
  method: "POST",
  path: "/api/system/sample-content/discard",
  summary: "Remove the notice of a failed load of the sample content, and its log",
  response: json(SampleContentResponseSchema),
});
