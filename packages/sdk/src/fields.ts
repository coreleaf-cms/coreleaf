import { ApiError } from "./client.ts";
import type { Issue } from "./errors.ts";

/**
 * A problem to show next to a field or on the form. Show a message translated
 * from `code` and `params`; `message` is English and technical (ADR 0017).
 */
export interface FieldIssue {
  /** An issue code (`required`, `too_small`…), or the error's code when it has no issues. */
  code: string;
  message: string;
  params?: Record<string, unknown>;
}

/** The problems of a failed submission: by form field, and for the form as a whole. */
export interface FieldErrors {
  /** Keyed by the field's path in the body, dot-separated: `values.gallery.0.alt`. */
  fields: Record<string, FieldIssue[]>;
  /** Problems that belong to no field: the query, the params, a header, the whole body. */
  form: FieldIssue[];
}

type IssueInput = Pick<Issue, "path" | "message"> & Partial<Pick<Issue, "code" | "params">>;

const issueOf = ({ code, message, params }: IssueInput): FieldIssue => ({
  code: code ?? "invalid",
  message,
  ...(params !== undefined && { params }),
});

/**
 * Maps an error to the fields of the form that sent the body (ADR 0017). An
 * issue at `["body", "values", "title"]` belongs to the field `values.title`;
 * any other issue, and any error without issues, goes to `form`.
 *
 * Also takes a list of issues located in the request, as a form's own checks
 * produce them before sending: one mapper for the client's issues and the
 * server's.
 */
export function fieldErrors(error: unknown): FieldErrors {
  const result: FieldErrors = { fields: {}, form: [] };
  let issues: readonly IssueInput[];
  if (Array.isArray(error)) {
    issues = error as IssueInput[];
  } else if (!(error instanceof ApiError)) {
    result.form.push({
      code: "unknown",
      message: error instanceof Error ? error.message : String(error),
    });
    return result;
  } else if (error.issues.length === 0) {
    // A body over the limit names it, so the form can say how large it may be.
    const maxBytes =
      error.code === "payload_too_large" &&
      typeof error.details === "object" &&
      error.details !== null &&
      typeof (error.details as { maxBytes?: unknown }).maxBytes === "number"
        ? (error.details as { maxBytes: number }).maxBytes
        : undefined;
    result.form.push({
      code: error.code,
      message: error.message,
      ...(maxBytes !== undefined && { params: { maxBytes } }),
    });
    return result;
  } else {
    issues = error.issues;
  }
  for (const issue of issues) {
    const [location, ...field] = issue.path;
    if (location === "body" && field.length > 0) {
      const key = field.join(".");
      result.fields[key] = [...(result.fields[key] ?? []), issueOf(issue)];
    } else {
      result.form.push(issueOf(issue));
    }
  }
  return result;
}
