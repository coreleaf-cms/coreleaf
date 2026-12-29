/**
 * Templates that threw (ADR 0027): the last ones, kept in memory for
 * Settings → System (task 2). Plain text, trimmed, never a stack: an error
 * may carry HTML or data; the whole error goes to the server log only.
 */
export interface RenderError {
  readonly path: string;
  readonly template: string;
  /** At most `MAX_RENDER_ERROR_LENGTH` characters. */
  readonly message: string;
  readonly at: string;
}

export interface RenderErrorLog {
  record(error: { path: string; template: string; error: unknown; at: Date }): void;
  /** Newest first. */
  entries(): RenderError[];
}

/** How many errors are kept; older ones are dropped. */
export const MAX_RENDER_ERRORS = 50;
/** The longest message kept, in characters. */
export const MAX_RENDER_ERROR_LENGTH = 300;

/** The first line of an error's message, trimmed: never its stack. */
export function renderErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const line = raw.split("\n", 1)[0] ?? "";
  const chars = [...line];
  return chars.length <= MAX_RENDER_ERROR_LENGTH
    ? line
    : `${chars.slice(0, MAX_RENDER_ERROR_LENGTH - 1).join("")}…`;
}

export function createRenderErrorLog(): RenderErrorLog {
  const kept: RenderError[] = [];
  return {
    record({ path, template, error, at }) {
      kept.unshift({ path, template, message: renderErrorMessage(error), at: at.toISOString() });
      if (kept.length > MAX_RENDER_ERRORS) kept.length = MAX_RENDER_ERRORS;
    },
    entries: () => kept.map((entry) => ({ ...entry })),
  };
}
