import { createHash } from "node:crypto";

/** Names of generated tables, indexes and constraints (ADR 0007). */

const tableSlug = (slug: string) => slug.replaceAll("-", "_");

export const collectionTableName = (slug: string) => `cms_c_${tableSlug(slug)}`;
export const singletonTableName = (slug: string) => `cms_s_${tableSlug(slug)}`;
export const fieldTableName = (mainTable: string, column: string) => `${mainTable}__${column}`;
export const groupColumnName = (field: string, subfield: string) => `${field}__${subfield}`;

/** A short deterministic name that never depends on the length of what it covers. */
export function constraintName(prefix: "ix" | "uq" | "fk" | "pk", ...parts: string[]): string {
  const hash = createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 16);
  return `cms_${prefix}_${hash}`;
}
