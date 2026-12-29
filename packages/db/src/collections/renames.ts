import type { Field, Subfield } from "@coreleaf/schema";
import type { FieldRename } from "./plan.ts";

type AnyField = Field | Subfield;

/** What the `renamedFrom` of code definitions mean against the stored definition. */
export interface CodeRenames {
  /** Renames for `planMigration`. */
  renames: FieldRename[];
  /** `renamedFrom` that has nothing left to do: it can be removed from the code. */
  stale: string[];
  /** A field whose old and new names both exist: the rename cannot be applied. */
  conflicts: string[];
}

/**
 * Reads the `renamedFrom` of the next fields (ADR 0016). For each one:
 * the old field exists and the new one does not → rename; the new one exists
 * and the old one does not → nothing to do (stale); both exist → conflict.
 * Without a previous definition there is nothing to rename.
 */
export function renamesFromCode(
  previous: readonly Field[] | undefined,
  next: readonly Field[],
): CodeRenames {
  const result: CodeRenames = { renames: [], stale: [], conflicts: [] };
  if (previous === undefined) return result;
  walk(previous, next, [], [], result);
  return result;
}

function walk(
  previous: readonly AnyField[],
  next: readonly AnyField[],
  previousPath: string[],
  nextPath: string[],
  result: CodeRenames,
): void {
  const has = (name: string) => previous.find((field) => field.name === name);
  for (const field of next) {
    let previousName = field.name;
    const to = [...nextPath, field.name].join(".");
    if (field.renamedFrom !== undefined && field.renamedFrom !== field.name) {
      const from = [...previousPath, field.renamedFrom].join(".");
      const oldExists = has(field.renamedFrom) !== undefined;
      const newExists = has(field.name) !== undefined;
      if (oldExists && newExists) {
        result.conflicts.push(
          `"${to}" says it was renamed from "${from}", but both fields exist in the stored definition; remove renamedFrom or one of the fields`,
        );
      } else if (oldExists) {
        result.renames.push({ from, to });
        previousName = field.renamedFrom;
      } else {
        result.stale.push(
          newExists
            ? `"${to}" was already renamed from "${from}"; renamedFrom can be removed`
            : `"${to}" has renamedFrom "${from}", but neither field exists in the stored definition; renamedFrom can be removed`,
        );
      }
    }
    const before = has(previousName);
    if (field.type === "group" && before?.type === "group") {
      walk(
        before.fields,
        field.fields,
        [...previousPath, previousName],
        [...nextPath, field.name],
        result,
      );
    }
  }
}
