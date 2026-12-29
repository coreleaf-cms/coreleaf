/**
 * Errors of the engine. Each has a stable `code` that the HTTP layer maps to a
 * status (phase 1, task 6) without depending on the classes.
 */
export class CmsError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class NotFoundError extends CmsError {
  constructor(message: string) {
    super("not_found", message);
  }
}

/**
 * A problem with one value of the input. `code` is stable, for clients to
 * translate (ADR 0017); without one, the API sends `invalid`.
 */
export interface ValidationIssue {
  path: (string | number)[];
  message: string;
  code?: string | undefined;
  params?: Record<string, unknown> | undefined;
}

export class ValidationError extends CmsError {
  readonly issues: ValidationIssue[];

  constructor(issues: ValidationIssue[]) {
    const [first] = issues;
    const where = first === undefined || first.path.length === 0 ? "" : `${first.path.join(".")}: `;
    super("validation", `Invalid input: ${where}${first?.message ?? "unknown error"}`);
    this.issues = issues;
  }

  static at(path: (string | number)[], message: string, code?: string): ValidationError {
    return new ValidationError([{ path, message, ...(code !== undefined && { code }) }]);
  }
}

export class ConflictError extends CmsError {
  /**
   * The values in conflict, when the conflict is about some (a slug in use).
   * Not read-only: the HTTP layer puts them where they are in the request.
   */
  issues: ValidationIssue[];
  /** What the client needs to resolve it, such as `{ reason: "stale_version" }`. */
  readonly details: unknown;

  constructor(message: string, issues: ValidationIssue[] = [], details?: unknown) {
    super("conflict", message);
    this.issues = issues;
    this.details = details;
  }
}

/** The `details` of a conflict with an entry that changed since the client read it. */
export interface StaleVersionDetails {
  reason: "stale_version";
  /** The entry's version now; `null` when it could not be read again. */
  currentVersion: number | null;
}

export const staleVersion = (message: string, currentVersion: number | null): ConflictError =>
  new ConflictError(message, [], {
    reason: "stale_version",
    currentVersion,
  } satisfies StaleVersionDetails);

export class NotImplementedError extends CmsError {
  constructor(message: string) {
    super("not_implemented", message);
  }
}

/**
 * A schema change that could not be applied as requested (ADR 0007, ADR 0013).
 * `result` is the migration or taxonomy result with its dry run.
 */
export class MigrationError extends CmsError {
  readonly result: unknown;

  constructor(
    message: string,
    code: "migration_needs_confirmation" | "migration_not_applicable" | "plan_changed",
    result: unknown,
  ) {
    super(code, message);
    this.result = result;
  }
}

/** The problems of one file of the config folder; `path` is inside the file. */
export interface ConfigFileProblems {
  file: string;
  issues: ValidationIssue[];
}

/**
 * Files of the config folder that cannot be imported (ADR 0010). They are not
 * part of a request, so their problems are in `files`, never in `issues`.
 */
export class ConfigInvalidError extends CmsError {
  readonly files: ConfigFileProblems[];

  constructor(files: ConfigFileProblems[]) {
    const names = files.map((problems) => problems.file);
    super(
      "config_invalid",
      `The config folder has ${files.length} invalid file(s): ${names.join(", ")}; nothing changed`,
    );
    this.files = files;
  }
}
