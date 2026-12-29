import type { z } from "zod";
import { toSnakeCase } from "../naming.ts";

export type Issues = z.core.$RefinementCtx<unknown>["issues"];

/**
 * Two fields must not produce the same snake_case column (ADR 0007). Returns
 * the field names seen.
 */
export function pushDuplicateColumns(
  fields: readonly { name: string }[],
  path: (string | number)[],
  issues: Issues,
): Set<string> {
  const names = new Set<string>();
  const columns = new Map<string, string>();
  fields.forEach((field, index) => {
    const column = toSnakeCase(field.name);
    const other = columns.get(column);
    if (other !== undefined) {
      issues.push({
        code: "custom",
        message:
          other === field.name
            ? `Duplicate field: "${field.name}"`
            : `Fields "${other}" and "${field.name}" map to the same column "${column}"`,
        input: field.name,
        path: [...path, index, "name"],
      });
    }
    columns.set(column, field.name);
    names.add(field.name);
  });
  return names;
}
