import { z } from "zod";
import { QueryFlagSchema } from "../common.ts";
import { defineRoute, json } from "../route.ts";

/**
 * An import is planned first and then applied (D3 of phase 2 task 10, as
 * D1 of task 9): `?dryRun=true` answers the plan and its `planHash`;
 * applying needs `?expectedPlanHash=` with that hash, and answers
 * `plan_changed` with the new plan when it no longer matches.
 */
export const ConfigImportQuerySchema = z
  .object({
    /** Confirms the destructive changes shown by the plan. */
    confirm: QueryFlagSchema,
    /** Removes definitions created in the admin that have no file, with their content. */
    prune: QueryFlagSchema,
    /** Only plan. */
    dryRun: QueryFlagSchema,
    /** The `planHash` of the plan to apply. */
    expectedPlanHash: z.string().min(1).max(128).optional(),
  })
  .refine((query) => query.dryRun || query.expectedPlanHash !== undefined, {
    message:
      "Plan the import with ?dryRun=true, then apply it with its planHash as ?expectedPlanHash=",
    path: ["expectedPlanHash"],
  });

/** Where a secret setting stands; never its value (ADR 0025). */
export const SecretStatusSchema = z.strictObject({
  key: z.string(),
  /** `env`: a variable; `encrypted`: entered in the admin; `null`: not configured. */
  source: z.enum(["env", "encrypted"]).nullable(),
  env: z.string().nullable(),
  required: z.boolean(),
  /** Set in `cms.config.ts`. */
  locked: z.boolean(),
  available: z.boolean(),
  /** Why an encrypted value cannot be read: an error, never an empty value. */
  error: z.string().nullable(),
});

export const ConfigExportResponseSchema = z.strictObject({
  hash: z.string(),
  written: z.array(z.string()),
  removed: z.array(z.string()),
  /** Files in the folder that the CMS does not recognize: kept. */
  kept: z.array(z.string()),
  notices: z.array(z.string()),
});

const ImportItemSchema = z.strictObject({
  kind: z.enum(["collection", "singleton", "taxonomy"]),
  slug: z.string(),
  action: z.enum(["create", "update", "remove", "unchanged", "keep"]),
  destructive: z.boolean(),
  problems: z.array(z.string()),
  /** The dry run of the migration (ADR 0007). */
  migration: z.unknown().optional(),
  taxonomy: z.unknown().optional(),
  routes: z.unknown().optional(),
});

export const ConfigImportResponseSchema = z.strictObject({
  status: z.enum(["applied", "unchanged", "planned"]),
  /** The plan's hash, to send as `expectedPlanHash`. */
  planHash: z.string(),
  items: z.array(ImportItemSchema),
  settings: z.array(
    z.strictObject({
      key: z.string(),
      from: z.unknown(),
      to: z.unknown(),
      /** What changing it does besides storing it, such as posts that move (ADR 0025). */
      effect: z.strictObject({ destructive: z.boolean(), details: z.unknown() }).optional(),
    }),
  ),
  notices: z.array(z.string()),
  /** Where the copy of the database from before the import is. */
  snapshot: z.unknown().nullable(),
  /** Files in the folder that are not config files: not imported. */
  ignored: z.array(z.string()),
});

export type ConfigExportResponse = z.infer<typeof ConfigExportResponseSchema>;
export type ConfigImportResponse = z.infer<typeof ConfigImportResponseSchema>;

/** Export, import and drift of the config files (ADR 0010). */
export const config = {
  export: defineRoute({
    method: "POST",
    path: "/api/config/export",
    summary: "Write the config created in the admin to the config folder",
    response: json(ConfigExportResponseSchema),
  }),
  import: defineRoute({
    method: "POST",
    path: "/api/config/import",
    summary:
      "Plan (?dryRun=true) or apply the config folder to the database with ?expectedPlanHash=; destructive changes need ?confirm=true, removals ?prune=true",
    query: ConfigImportQuerySchema,
    response: json(ConfigImportResponseSchema),
  }),
};
