import type { z } from "zod";

/**
 * A validation problem with a stable `code`, so clients translate it instead
 * of showing `message`, which is English and technical (ADR 0017).
 *
 * - The codes of Zod, with the parameters a message needs: `too_small` and
 *   `too_big` (`minimum`/`maximum`, `origin`, `inclusive`), `invalid_format`
 *   (`format`), `invalid_value` (`values`), `invalid_type` (`expected`),
 *   `unrecognized_keys` (`keys`).
 * - `required`: a value that must be there is missing (an `invalid_type`,
 *   `invalid_value` or `invalid_union` on a value that is absent: Zod reports
 *   a missing option of a select as `invalid_value`).
 * - The codes of the rules of this package, given in `params.code` of a custom
 *   issue: `decimal` (`decimals`), `duplicate`, `too_small`/`too_big` for
 *   exact decimals, and in rich text `invalid_link`, `invalid_embed` and
 *   `alt_required`, `unknown_node`, `unknown_mark` and
 *   `unknown_attribute` (`name`).
 * - Codes of the core's own checks: `not_found`, `slug_taken`, `slug_invalid`,
 *   `slug_reserved`. `invalid` when nothing more precise is known.
 */
export interface SchemaIssue {
  path: (string | number)[];
  message: string;
  code: string;
  params?: Record<string, unknown>;
}

/** The parameters each code of Zod carries to the client. */
const PARAMS: Readonly<Record<string, readonly string[]>> = {
  too_small: ["minimum", "origin", "inclusive"],
  too_big: ["maximum", "origin", "inclusive"],
  invalid_format: ["format"],
  invalid_value: ["values"],
  invalid_type: ["expected"],
  unrecognized_keys: ["keys"],
  not_multiple_of: ["divisor"],
};

/** Codes Zod gives a value that must be there and is not. */
const ABSENT_CODES: ReadonlySet<string> = new Set([
  "invalid_type",
  "invalid_value",
  "invalid_union",
]);

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let value = input;
  for (const key of path) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return value;
}

/** Only values JSON keeps as they are: no `bigint`, no `undefined`. */
function plain(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(plain);
  return value;
}

function issueOf(issue: z.core.$ZodIssue, input: unknown): Omit<SchemaIssue, "path"> {
  const record = issue as unknown as Record<string, unknown>;
  if (issue.code === "custom") {
    const { code, ...rest } = (issue.params ?? {}) as Record<string, unknown>;
    return {
      message: issue.message,
      code: typeof code === "string" ? code : "custom",
      ...(Object.keys(rest).length > 0 && { params: rest }),
    };
  }
  if (ABSENT_CODES.has(issue.code) && valueAt(input, issue.path) === undefined) {
    return { message: issue.message, code: "required" };
  }
  const params: Record<string, unknown> = {};
  for (const name of PARAMS[issue.code] ?? []) {
    if (record[name] !== undefined) params[name] = plain(record[name]);
  }
  return {
    message: issue.message,
    code: issue.code,
    ...(Object.keys(params).length > 0 && { params }),
  };
}

/**
 * The issues of a failed parse, with their codes and `prefix` before each
 * path. `input` is what was parsed: it tells a missing value from a wrong one.
 */
export function issuesFromZod(
  error: z.ZodError,
  input: unknown,
  prefix: readonly (string | number)[] = [],
): SchemaIssue[] {
  return error.issues.map((issue) => ({
    path: [...prefix, ...issue.path.map((key) => (typeof key === "symbol" ? String(key) : key))],
    ...issueOf(issue, input),
  }));
}
