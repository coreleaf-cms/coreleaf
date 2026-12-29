import { executorFor, type Session } from "../session.ts";
import type { TableSet } from "./types.ts";

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/**
 * Published entries of a collection with no value in a top-level field, by
 * its tables before a change: what making the field required leaves behind
 * (they stay published, but cannot be published again without it). A text
 * value of `''` counts as none; a group has none when all its columns do.
 */
export async function countPublishedWithout(
  session: Session,
  tables: TableSet,
  field: string,
): Promise<number> {
  const main = tables.tables.find((table) => table.role === "main");
  if (main === undefined) return 0;
  const owned = tables.tables.find(
    (table) => table.role !== "main" && table.field.length === 1 && table.field[0] === field,
  );
  const columns = main.columns.filter((column) => column.field[0] === field);
  let missing: string;
  if (owned !== undefined) {
    const owner = owned.columns[0]?.name ?? "entry_id";
    missing = `NOT EXISTS (SELECT 1 FROM ${quote(owned.name)} o WHERE o.${quote(owner)} = e.id)`;
  } else if (columns.length > 0) {
    missing = columns
      .map((column) =>
        column.type.kind === "text"
          ? `(m.${quote(column.name)} IS NULL OR m.${quote(column.name)} = '')`
          : `m.${quote(column.name)} IS NULL`,
      )
      .join(" AND ");
  } else {
    return 0;
  }
  const [row] = await executorFor(session).all<{ n: number | string }>(
    `SELECT count(*) AS n FROM cms_entries e LEFT JOIN ${quote(main.name)} m ON m.entry_id = e.id
     WHERE e.collection = ? AND e.status = 'published' AND e.deleted_at IS NULL AND ${missing}`,
    [tables.slug],
  );
  return Number(row?.n ?? 0);
}

/**
 * Assignments of a taxonomy's terms to entries of a collection: what is
 * hidden when the collection stops supporting the taxonomy (they are kept).
 */
export async function countTermAssignments(
  session: Session,
  collection: string,
  taxonomy: string,
): Promise<number> {
  const [row] = await executorFor(session).all<{ n: number | string }>(
    `SELECT count(*) AS n FROM cms_entry_terms et
     JOIN cms_entries e ON e.id = et.entry_id
     JOIN cms_terms t ON t.id = et.term_id
     WHERE e.collection = ? AND t.taxonomy = ?`,
    [collection, taxonomy],
  );
  return Number(row?.n ?? 0);
}
