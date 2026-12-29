import {
  CmsError,
  ConfigInvalidError,
  ConflictError,
  ForbiddenError,
  ImportFailedError,
  MediaInUseError,
  MigrationError,
  PayloadTooLargeError,
  ValidationError,
} from "@coreleaf/core";
import { ERROR_STATUS, type ErrorBody } from "@coreleaf/sdk";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** HTTP status of each error `code` (from the contract in `@coreleaf/sdk`); any other code is a 500. */
export const STATUS_BY_CODE: Readonly<Record<string, ContentfulStatusCode>> = ERROR_STATUS;

/** Too many requests; `retryAfter` is in seconds. */
export class RateLimitedError extends CmsError {
  readonly retryAfter: number | null;

  constructor(retryAfter: number | null, message = "Too many requests; try again later") {
    super("rate_limited", message);
    this.retryAfter = retryAfter;
  }
}

/** The site cannot answer now, such as when its database does not respond (ADR 0054). */
export class ServiceUnavailableError extends CmsError {
  constructor(message = "The service is unavailable") {
    super("unavailable", message);
  }
}

export interface ErrorLogger {
  error(message: string, error: unknown): void;
}

function detailsOf(error: CmsError): unknown {
  if (error instanceof MigrationError) return error.result;
  if (error instanceof ConflictError && error.details !== undefined) return error.details;
  if (error instanceof MediaInUseError) return { references: error.references };
  if (error instanceof ImportFailedError) {
    return { applied: error.applied, snapshot: error.snapshot };
  }
  if (error instanceof PayloadTooLargeError) return { maxBytes: error.maxBytes };
  if (error instanceof ConfigInvalidError) return { files: error.files };
  if (error instanceof ForbiddenError && error.capability !== null) {
    return { capability: error.capability };
  }
  return undefined;
}

/** The status and body for an error; unknown errors are logged and hidden. */
export function describeError(
  error: unknown,
  logger: ErrorLogger,
): { status: ContentfulStatusCode; body: ErrorBody; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  if (error instanceof CmsError) {
    const status = STATUS_BY_CODE[error.code];
    if (status !== undefined) {
      const details = detailsOf(error);
      if (error instanceof RateLimitedError && error.retryAfter !== null) {
        headers["retry-after"] = String(error.retryAfter);
      }
      return {
        status,
        headers,
        body: {
          error: {
            code: error.code,
            message: error.message,
            ...((error instanceof ValidationError ||
              (error instanceof ConflictError && error.issues.length > 0)) && {
              issues: error.issues.map(({ path, message, code, params }) => ({
                path,
                message,
                code: code ?? "invalid",
                ...(params !== undefined && { params }),
              })),
            }),
            ...(details !== undefined && { details }),
          },
        },
      };
    }
  }
  if (error instanceof HTTPException && error.status < 500) {
    const code = error.status === 413 ? "payload_too_large" : "bad_request";
    return {
      status: error.status,
      headers,
      body: { error: { code, message: error.message || "Bad request" } },
    };
  }
  logger.error("Unhandled error in a request", error);
  return {
    status: 500,
    headers,
    body: { error: { code: "internal", message: "Something went wrong on the server" } },
  };
}

export function errorResponse(c: Context, error: unknown, logger: ErrorLogger): Response {
  const { status, body, headers } = describeError(error, logger);
  return c.json(body, status, headers);
}

/**
 * An operation that changes data in use and needs `confirm`, outside schema
 * migrations (e.g. deleting a term). `details` is its dry run.
 */
export class ConfirmationRequiredError extends ConflictError {
  constructor(message: string, details: unknown) {
    super(message, [], details);
  }
}
