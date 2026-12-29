// A template's data block (ADR 0058): its queries, in strict JSON, at the
// top of the file. The core reads it without rendering the template; the
// engine's `data` tag renders nothing. What the queries say is checked by
// the core, with the vocabulary of `q` (ADR 0027).

/** Where a data block is wrong. */
export interface DataBlockProblem {
  readonly message: string;
  /** 1-based. */
  readonly line: number;
}

export interface DataBlock {
  /** The block's JSON; `null` without a block, or when it is wrong. */
  readonly value: unknown;
  readonly problems: readonly DataBlockProblem[];
}

const OPEN = /\{%-?\s*data\s*-?%\}/g;
const CLOSE = /\{%-?\s*enddata\s*-?%\}/;
/** What may come before the block: whitespace and comments. */
const LEADING =
  /^(?:\s+|\{%-?\s*#[^%]*?-?%\}|\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\})*/;

const lineAt = (source: string, offset: number) => source.slice(0, offset).split("\n").length;

/** Reads the data block of a template's source: one at most, first in the file. */
export function readDataBlock(source: string): DataBlock {
  const opens = [...source.matchAll(OPEN)];
  const [first, second] = opens;
  if (first === undefined) return { value: null, problems: [] };
  const problems: DataBlockProblem[] = [];
  if (second !== undefined) {
    problems.push({
      message: "A template has one data block at most",
      line: lineAt(source, second.index),
    });
  }
  const leading = LEADING.exec(source)?.[0].length ?? 0;
  if (first.index !== leading) {
    problems.push({
      message: "The data block goes first in the template: only whitespace and comments before it",
      line: lineAt(source, first.index),
    });
  }
  const start = first.index + first[0].length;
  const close = CLOSE.exec(source.slice(start));
  if (close === null) {
    problems.push({
      message: "The data block has no {% enddata %}",
      line: lineAt(source, first.index),
    });
    return { value: null, problems };
  }
  const body = source.slice(start, start + close.index);
  let value: unknown = null;
  try {
    value = JSON.parse(body);
  } catch (error) {
    problems.push({
      message: `The data block is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      line: lineAt(source, start),
    });
  }
  if (value !== null && (typeof value !== "object" || Array.isArray(value))) {
    problems.push({
      message: "The data block is a JSON object: its keys are the names the template reads",
      line: lineAt(source, start),
    });
    value = null;
  }
  return { value: problems.length > 0 ? null : value, problems };
}
