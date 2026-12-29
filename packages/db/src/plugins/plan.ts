import { definitionHash } from "../collections/hash.ts";
import type { MigrationStep, Refusal } from "../collections/plan.ts";
import type { ColumnDescription, TableDescription } from "../collections/types.ts";
import { describePluginTables, type PluginTables } from "./describe.ts";

/** The change of a plugin's tables between two declarations (ADR 0035). */
export interface PluginTablesPlan {
  segment: string;
  previous: PluginTables;
  next: PluginTables;
  /** Of the stored declaration: a plan made against another one is stale. */
  previousHash: string;
  nextHash: string;
  steps: MigrationStep[];
  /** Changes the planner does not migrate. A plan with refusals cannot be applied. */
  refusals: Refusal[];
}

/** The hash of a declaration, stored with it to detect concurrent changes. */
export const pluginTablesHash = (tables: PluginTables): string => definitionHash(tables);

const sameType = (a: ColumnDescription, b: ColumnDescription) =>
  JSON.stringify(a.type) === JSON.stringify(b.type) && a.default === b.default;

const sameKeys = (a: TableDescription, b: TableDescription) =>
  JSON.stringify(a.primaryKey) === JSON.stringify(b.primaryKey) &&
  JSON.stringify(a.foreignKeys) === JSON.stringify(b.foreignKeys);

/** Tables ordered so that a table comes after those its foreign keys point to. */
export function parentsFirst(tables: TableDescription[]): TableDescription[] {
  const ordered: TableDescription[] = [];
  const placed = new Set<string>();
  const visit = (table: TableDescription, path: Set<string>) => {
    if (placed.has(table.name) || path.has(table.name)) return;
    path.add(table.name);
    for (const key of table.foreignKeys) {
      const parent = tables.find((t) => t.name === key.table);
      if (parent !== undefined && parent !== table) visit(parent, path);
    }
    placed.add(table.name);
    ordered.push(table);
  };
  for (const table of tables) visit(table, new Set());
  return ordered;
}

/**
 * Plans the change from one declaration of a plugin's tables to the next
 * (ADR 0035): tables, nullable columns and indexes are added and dropped.
 * Changing a column's type or `notNull`, a primary key or a foreign key, and
 * adding a `notNull` column to an existing table are refused: a plugin adds
 * a new column or table instead.
 */
export function planPluginTables(
  segment: string,
  previous: PluginTables,
  next: PluginTables,
): PluginTablesPlan {
  const before = describePluginTables(segment, previous);
  const after = describePluginTables(segment, next);
  const steps: MigrationStep[] = [];
  const refusals: Refusal[] = [];
  const refuse = (field: string, message: string) => refusals.push({ field, message });
  const declared = (table: TableDescription) => table.name.slice(`cms_p_${segment}_`.length);

  const dropped = before.filter((t) => !after.some((a) => a.name === t.name));
  for (const table of parentsFirst(dropped).reverse()) {
    steps.push({ op: "dropTable", table: table.name, field: declared(table) });
  }

  const created: TableDescription[] = [];
  for (const table of after) {
    const old = before.find((b) => b.name === table.name);
    if (old === undefined) {
      created.push(table);
      continue;
    }
    const name = declared(table);
    if (!sameKeys(old, table)) {
      refuse(name, `Changing the primary or foreign keys of "${name}" is not supported`);
      continue;
    }
    const field = (column: string) => `${name}.${column}`;
    for (const index of old.indexes) {
      if (!table.indexes.some((i) => i.name === index.name)) {
        steps.push({ op: "dropIndex", table: table.name, index, field: name });
      }
    }
    for (const column of old.columns) {
      const now = table.columns.find((c) => c.name === column.name);
      if (now === undefined) {
        steps.push({
          op: "dropColumn",
          table: table.name,
          key: table.primaryKey.columns[0] ?? column.name,
          column: column.name,
          field: field(column.name),
        });
      } else if (!sameType(column, now) || column.notNull !== now.notNull) {
        refuse(
          field(column.name),
          `Changing the type, notNull or default of "${field(column.name)}" is not supported: add a new column instead`,
        );
      }
    }
    for (const column of table.columns) {
      if (old.columns.some((c) => c.name === column.name)) continue;
      if (column.notNull && column.default === undefined) {
        refuse(
          field(column.name),
          `A column added to the existing table "${name}" is notNull only with a default: "${column.name}"`,
        );
        continue;
      }
      steps.push({ op: "addColumn", table: table.name, column, field: field(column.name) });
    }
    for (const index of table.indexes) {
      if (!old.indexes.some((i) => i.name === index.name)) {
        steps.push({ op: "createIndex", table: table.name, index, field: name });
      }
    }
  }
  for (const table of parentsFirst(created)) {
    steps.push({ op: "createTable", table });
  }

  return {
    segment,
    previous,
    next,
    previousHash: pluginTablesHash(previous),
    nextHash: pluginTablesHash(next),
    steps,
    refusals,
  };
}
