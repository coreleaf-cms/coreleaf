import { z } from "zod";

/** HTTP status of each error `code` the API returns (ADR 0017). */
export const ERROR_STATUS = {
  bad_request: 400,
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  /** An admin set the password: only changing it and signing out are allowed (D5 of phase 2 task 10). */
  password_change_required: 403,
  /** A plugin reached a service its approved permissions do not grant (ADR 0034). */
  plugin_permission: 403,
  not_found: 404,
  conflict: 409,
  migration_needs_confirmation: 409,
  /** The plan applied is not the one of `expectedPlanHash`; `details` carries the new one. */
  plan_changed: 409,
  payload_too_large: 413,
  config_invalid: 422,
  hook_rejected: 422,
  migration_not_applicable: 422,
  /** A plugin failed to load or to activate, and was left deactivated (ADR 0033). */
  plugin_failed: 422,
  rate_limited: 429,
  internal: 500,
  import_failed: 500,
  not_implemented: 501,
  /** A secret setting has no usable value (ADR 0025): the site's setup, not the request. */
  secret_unavailable: 503,
  /** The site cannot answer now: its database does not respond (`GET /api/health`, ADR 0054). */
  unavailable: 503,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_STATUS;

export const ERROR_CODES = Object.keys(ERROR_STATUS) as ErrorCode[];

export const ErrorCodeSchema = z.enum(ERROR_CODES as [ErrorCode, ...ErrorCode[]]);

/** The parts of a request an issue can point to (ADR 0017). */
export const ISSUE_LOCATIONS = ["body", "query", "params", "header"] as const;

export type IssueLocation = (typeof ISSUE_LOCATIONS)[number];

/**
 * Where an invalid value is, location first: `["body", "values", "title"]`,
 * `["query", "limit"]`, `["header", "content-type"]`.
 */
export const IssuePathSchema = z.array(z.union([z.string(), z.number()]));

export const IssueSchema = z.strictObject({
  path: IssuePathSchema,
  /** English and technical: for logs and developers. Clients translate `code`. */
  message: z.string(),
  /**
   * Stable, for clients to translate: the codes of Zod (`too_small`,
   * `invalid_format`…), `required`, and the CMS's own (`decimal`, `duplicate`,
   * `not_found`, `slug_taken`…). `invalid` when nothing more precise is known
   * (ADR 0017).
   */
  code: z.string().default("invalid"),
  /** What a translated message needs: `minimum`, `maximum`, `origin`, `decimals`… */
  params: z.record(z.string(), z.unknown()).optional(),
});

export type Issue = z.infer<typeof IssueSchema>;

/** Every error response of the API (ADR 0017). */
export const ErrorBodySchema = z.strictObject({
  error: z.strictObject({
    /**
     * Stable, machine-readable; one of `ERROR_CODES`. A string rather than the
     * enum, so a client keeps working when a newer server adds a code.
     */
    code: z.string(),
    message: z.string(),
    /** Invalid fields, for `validation`; the values in conflict, for some `conflict`s. */
    issues: z.array(IssueSchema).optional(),
    /** What a client needs to act on the error: a dry run, references, a limit. */
    details: z.unknown().optional(),
  }),
});

export type ErrorBody = z.infer<typeof ErrorBodySchema>;

/** `details` of `config_invalid`: the problems of each file, with paths inside the file. */
export const ConfigInvalidDetailsSchema = z.strictObject({
  files: z.array(z.strictObject({ file: z.string(), issues: z.array(IssueSchema) })),
});

export type ConfigInvalidDetails = z.infer<typeof ConfigInvalidDetailsSchema>;
