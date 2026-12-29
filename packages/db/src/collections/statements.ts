import { DECIMAL_PRECISION } from "@coreleaf/schema";
import type { Database } from "../database.ts";
import { postgresColumn, postgresCreateTable } from "../dialects/postgres/ddl.ts";
import { sqliteColumn, sqliteCreateTable } from "../dialects/sqlite/ddl.ts";
import { quote } from "./ddl.ts";
import type { MigrationStep } from "./plan.ts";
import type { ColumnType } from "./types.ts";
import { toDatabaseValue } from "./values.ts";

/** A statement with `?` placeholders. */
export interface Statement {
  text: string;
  params: unknown[];
}

export interface StepStatements {
  statements: Statement[];
  /** SQLite only: a table that must be rebuilt from its final description. */
  rebuild?: string;
}

type Dialect = Database["dialect"];

const run = (text: string, ...params: unknown[]): Statement => ({ text, params });

/**
 * The statements of one step (ADR 0007). On SQLite, dropping a column rebuilds
 * the table at the end of the plan instead, because a column with a foreign
 * key or an index cannot be dropped in place.
 */
export function stepStatements(dialect: Dialect, step: MigrationStep): StepStatements {
  const sqlite = dialect === "sqlite";
  switch (step.op) {
    case "createIndex":
      return {
        statements: [
          run(
            `CREATE ${step.index.unique ? "UNIQUE " : ""}INDEX IF NOT EXISTS ${quote(step.index.name)} ON ${quote(step.table)} (${step.index.columns.map(quote).join(", ")})`,
          ),
        ],
      };
    case "dropIndex":
      return { statements: [run(`DROP INDEX IF EXISTS ${quote(step.index.name)}`)] };
    case "createTable":
      return { statements: createTable(dialect, step.table) };
    case "dropTable":
      return { statements: [run(`DROP TABLE ${quote(step.table)}`)] };
    case "renameTable":
      return {
        statements: [run(`ALTER TABLE ${quote(step.from)} RENAME TO ${quote(step.to)}`)],
      };
    case "renameColumn":
      return {
        statements: [
          run(
            `ALTER TABLE ${quote(step.table)} RENAME COLUMN ${quote(step.from)} TO ${quote(step.to)}`,
          ),
        ],
      };
    case "addColumn": {
      const table = quote(step.table);
      const fk = step.foreignKey;
      const reference =
        fk === undefined
          ? ""
          : ` REFERENCES ${quote(fk.table)} (${fk.foreignColumns.map(quote).join(", ")}) ON DELETE ${fk.onDelete.toUpperCase()}`;
      const statements = sqlite
        ? [
            run(
              `ALTER TABLE ${table} ADD COLUMN ${sqliteColumn(step.column)}${fk === undefined ? "" : ` CONSTRAINT ${quote(fk.name)}${reference}`}`,
            ),
          ]
        : [run(`ALTER TABLE ${table} ADD COLUMN ${postgresColumn(step.column)}`)];
      if (!sqlite && fk !== undefined) {
        statements.push(
          run(
            `ALTER TABLE ${table} ADD CONSTRAINT ${quote(fk.name)} FOREIGN KEY (${fk.columns.map(quote).join(", ")})${reference}`,
          ),
        );
      }
      if (step.index !== undefined) {
        statements.push(
          run(
            `CREATE INDEX ${quote(step.index.name)} ON ${table} (${step.index.columns.map(quote).join(", ")})`,
          ),
        );
      }
      return { statements };
    }
    case "dropColumn":
      return sqlite
        ? { statements: [], rebuild: step.table }
        : {
            statements: [run(`ALTER TABLE ${quote(step.table)} DROP COLUMN ${quote(step.column)}`)],
          };
    case "backfill": {
      const column = quote(step.column);
      return {
        statements: [
          run(
            `UPDATE ${quote(step.table)} SET ${column} = ${placeholder(dialect, step.type)} WHERE ${column} IS NULL`,
            toDatabaseValue(dialect, step.type, step.value),
          ),
        ],
      };
    }
    case "backfillJoin":
      return {
        statements: step.values.map((value, position) =>
          run(
            `INSERT INTO ${quote(step.table)} (${quote(step.owner.column)}, ${quote(step.valueColumn)}, "position") SELECT ${quote(step.owner.column)}, ?, ${position} FROM ${quote(step.owner.table)}`,
            value,
          ),
        ),
      };
    case "convertColumn":
      return { statements: [convert(dialect, step)] };
    case "moveToJoinTable": {
      const owner = step.join.columns[0]?.name ?? step.key;
      const statements = [
        ...createTable(dialect, step.join),
        run(
          `INSERT INTO ${quote(step.join.name)} (${quote(owner)}, ${quote(step.valueColumn)}, "position") SELECT ${quote(step.key)}, ${quote(step.column)}, 0 FROM ${quote(step.table)} WHERE ${quote(step.column)} IS NOT NULL`,
        ),
      ];
      if (sqlite) return { statements, rebuild: step.table };
      statements.push(run(`ALTER TABLE ${quote(step.table)} DROP COLUMN ${quote(step.column)}`));
      return { statements };
    }
    case "replaceOptions":
      return { statements: replaceOptions(dialect, step) };
  }
}

function createTable(
  dialect: Dialect,
  table: Extract<MigrationStep, { op: "createTable" }>["table"],
): Statement[] {
  const statements = dialect === "sqlite" ? sqliteCreateTable(table) : postgresCreateTable(table);
  return statements.map((text) => run(text));
}

/** JSON parameters are cast from text: a jsonb-typed parameter would be encoded again. */
function placeholder(dialect: Dialect, type: ColumnType): string {
  return dialect === "postgres" && type.kind === "json" ? "cast(? AS text)::jsonb" : "?";
}

const EMPTY_DOCUMENT = JSON.stringify({
  type: "doc",
  version: 1,
  content: [{ type: "paragraph" }],
});

function convert(
  dialect: Dialect,
  step: Extract<MigrationStep, { op: "convertColumn" }>,
): Statement {
  const table = quote(step.table);
  const c = quote(step.column);
  const sqlite = dialect === "sqlite";
  switch (step.conversion) {
    case "rescale": {
      const to = step.to.kind === "decimal" ? step.to.decimals : 0;
      const from = step.from.kind === "decimal" ? step.from.decimals : 0;
      // SQLite: scaled INTEGER in both types, so only the values change.
      if (sqlite) return run(`UPDATE ${table} SET ${c} = ${c} * ${10n ** BigInt(to - from)}`);
      const type = `numeric(${DECIMAL_PRECISION}, ${to})`;
      return run(`ALTER TABLE ${table} ALTER COLUMN ${c} TYPE ${type} USING ${c}::${type}`);
    }
    case "wrapRichText": {
      // One paragraph per value; an empty string becomes an empty paragraph.
      if (sqlite) {
        return run(
          `UPDATE ${table} SET ${c} = CASE WHEN ${c} = '' THEN ? ELSE json_object('type', 'doc', 'version', 1, 'content', json_array(json_object('type', 'paragraph', 'content', json_array(json_object('type', 'text', 'text', ${c}))))) END WHERE ${c} IS NOT NULL`,
          EMPTY_DOCUMENT,
        );
      }
      return run(
        `ALTER TABLE ${table} ALTER COLUMN ${c} TYPE jsonb USING CASE WHEN ${c} IS NULL THEN NULL WHEN ${c} = '' THEN '${EMPTY_DOCUMENT}'::jsonb ELSE jsonb_build_object('type', 'doc', 'version', 1, 'content', jsonb_build_array(jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', ${c}))))) END`,
      );
    }
    case "wrapList":
      if (sqlite) return run(`UPDATE ${table} SET ${c} = json_array(${c}) WHERE ${c} IS NOT NULL`);
      return run(
        `ALTER TABLE ${table} ALTER COLUMN ${c} TYPE jsonb USING CASE WHEN ${c} IS NULL THEN NULL ELSE jsonb_build_array(${c}) END`,
      );
  }
}

function replaceOptions(
  dialect: Dialect,
  step: Extract<MigrationStep, { op: "replaceOptions" }>,
): Statement[] {
  const table = quote(step.table);
  const c = quote(step.column);
  const key = quote(step.key);
  const statements: Statement[] = [];
  for (const { from, to } of step.changes) {
    // Undecided options are unused: the dry run refuses the plan otherwise.
    if (to === undefined) continue;
    switch (step.storage) {
      case "value":
        statements.push(run(`UPDATE ${table} SET ${c} = ? WHERE ${c} = ?`, to, from));
        break;
      case "join":
        if (to === null) {
          statements.push(run(`DELETE FROM ${table} WHERE ${c} = ?`, from));
        } else {
          // An owner that already has the target keeps that row only.
          statements.push(
            run(
              `DELETE FROM ${table} WHERE ${c} = ? AND ${key} IN (SELECT ${key} FROM ${table} WHERE ${c} = ?)`,
              from,
              to,
            ),
            run(`UPDATE ${table} SET ${c} = ? WHERE ${c} = ?`, to, from),
          );
        }
        break;
      case "list":
        statements.push(
          dialect === "sqlite"
            ? run(
                `UPDATE ${table} SET ${c} = (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT CASE WHEN e.value = ? THEN ? ELSE e.value END AS v, min(e.key) AS k FROM json_each(${table}.${c}) AS e GROUP BY v) WHERE v IS NOT NULL ORDER BY k)) WHERE EXISTS (SELECT 1 FROM json_each(${table}.${c}) AS e WHERE e.value = ?)`,
                from,
                to,
                from,
              )
            : run(
                `UPDATE ${table} SET ${c} = (SELECT coalesce(jsonb_agg(v ORDER BY k), '[]'::jsonb) FROM (SELECT v, min(o) AS k FROM (SELECT CASE WHEN e.value = cast(? AS text) THEN cast(? AS text) ELSE e.value END AS v, e.o FROM jsonb_array_elements_text(${table}.${c}) WITH ORDINALITY AS e(value, o)) AS x WHERE v IS NOT NULL GROUP BY v) AS y) WHERE ${c} @> jsonb_build_array(cast(? AS text))`,
                from,
                to,
                from,
              ),
        );
        break;
    }
  }
  return statements;
}
