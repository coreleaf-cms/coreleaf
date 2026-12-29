import { DECIMAL_PRECISION } from "@coreleaf/schema";
import { type SQL, sql } from "drizzle-orm";
import type { Database } from "../database.ts";
import { select } from "../internal/raw.ts";
import { quote } from "./ddl.ts";
import { isDestructiveStep, type MigrationPlan, type MigrationStep } from "./plan.ts";
import type { ColumnType } from "./types.ts";
import { scaleDecimal, unscaleDecimal } from "./values.ts";

/** At most this many failing values are listed per step. */
const MAX_LISTED_FAILURES = 100;

export interface StepPreview {
  step: MigrationStep;
  /** The table the step changes, by its name before the plan runs; absent for new tables. */
  existingTable?: string;
  destructive: boolean;
  /** Rows the step changes or removes; for renames and backfills, the rows of the table. */
  rows: number;
  /** Values that the step cannot convert, identified by their row key. */
  failures: { key: string; value: unknown }[];
  /** Total number of failing values (`failures` lists at most 100). */
  failureCount: number;
  /** For `replaceOptions`: rows that use each removed option. */
  usage?: { value: string; rows: number }[];
}

export interface MigrationPreview {
  plan: MigrationPlan;
  steps: StepPreview[];
  /** True when applying the plan needs an explicit confirmation (ADR 0007). */
  destructive: boolean;
  /** Why the plan cannot be applied as it is: refusals, failing values, undecided options. */
  problems: string[];
  applicable: boolean;
}

/**
 * Dry run of a plan (ADR 0007): counts the rows each step affects and lists the
 * values that cannot be converted, without changing anything.
 */
export async function previewMigration(
  database: Database,
  plan: MigrationPlan,
): Promise<MigrationPreview> {
  const names = new CurrentNames();
  const steps: StepPreview[] = [];
  for (const step of plan.steps) {
    const preview = await previewStep(database, step, names);
    const table =
      step.op === "renameTable" ? step.from : step.op === "createTable" ? undefined : step.table;
    if (table !== undefined && !names.isNew(table)) preview.existingTable = names.table(table);
    steps.push(preview);
    names.apply(step);
  }
  const problems = plan.refusals.map((r) => r.message);
  for (const preview of steps) {
    if (preview.failureCount > 0) {
      problems.push(
        `${preview.failureCount} value(s) of "${fieldOf(preview.step)}" cannot be converted`,
      );
    }
    if (preview.step.op === "replaceOptions") {
      for (const change of preview.step.changes) {
        const used = preview.usage?.find((u) => u.value === change.from)?.rows ?? 0;
        if (used > 0 && change.to === undefined) {
          problems.push(
            `Option "${change.from}" of "${preview.step.field}" is used by ${used} row(s): reassign it to another option or set it to null`,
          );
        }
      }
    }
  }
  return {
    plan,
    steps,
    destructive: steps.some((s) => s.destructive),
    problems,
    applicable: problems.length === 0,
  };
}

async function previewStep(
  database: Database,
  step: MigrationStep,
  names: CurrentNames,
): Promise<StepPreview> {
  const preview: StepPreview = {
    step,
    destructive: isDestructiveStep(step) === true,
    rows: 0,
    failures: [],
    failureCount: 0,
  };
  const count = async (table: string, where?: SQL): Promise<number> => {
    if (names.isNew(table)) return 0;
    const query = sql`select count(*) as n from ${sql.raw(quote(names.table(table)))}`;
    if (where !== undefined) query.append(sql` where `).append(where);
    const [row] = await select<{ n: number | string | bigint }>(database, query);
    return Number(row?.n ?? 0);
  };
  const column = (table: string, name: string) => sql.raw(quote(names.column(table, name)));

  switch (step.op) {
    case "createIndex":
    case "dropIndex":
    case "createTable":
    case "addColumn":
      return preview;
    case "dropTable":
    case "renameTable":
      preview.rows = await count(step.op === "dropTable" ? step.table : step.from);
      return preview;
    case "backfill":
      preview.rows = await count(step.table);
      return preview;
    case "backfillJoin":
      preview.rows = await count(step.owner.table);
      return preview;
    case "renameColumn":
      preview.rows = await count(step.table);
      return preview;
    case "dropColumn":
    case "moveToJoinTable":
      preview.rows = await count(step.table, sql`${column(step.table, step.column)} is not null`);
      return preview;
    case "convertColumn": {
      const target = column(step.table, step.column);
      preview.rows = await count(step.table, sql`${target} is not null`);
      if (step.conversion === "rescale" && !names.isNew(step.table)) {
        const limit = rescaleLimit(database.dialect, step.from, step.to);
        const failing = sql`abs(${target}) >= ${sql.raw(limit)}`;
        preview.failureCount = await count(step.table, failing);
        if (preview.failureCount > 0) {
          // As text: scaled SQLite decimals can exceed Number.MAX_SAFE_INTEGER.
          const rows = await select<{ key: unknown; value: string }>(
            database,
            sql`select ${column(step.table, step.key)} as key, cast(${target} as text) as value from ${sql.raw(quote(names.table(step.table)))} where ${failing} limit ${sql.raw(String(MAX_LISTED_FAILURES))}`,
          );
          preview.failures = rows.map((r) => ({
            key: String(r.key),
            value: apiValue(database.dialect, step.from, r.value),
          }));
        }
      }
      return preview;
    }
    case "replaceOptions": {
      const target = column(step.table, step.column);
      preview.usage = [];
      for (const change of step.changes) {
        const uses =
          step.storage === "list"
            ? database.dialect === "sqlite"
              ? sql`exists (select 1 from json_each(${target}) where json_each.value = ${change.from})`
              : // A jsonb-typed parameter would be JSON-encoded again by the driver.
                sql`${target} @> jsonb_build_array(${change.from}::text)`
            : sql`${target} = ${change.from}`;
        preview.usage.push({ value: change.from, rows: await count(step.table, uses) });
      }
      preview.rows = preview.usage.reduce((sum, u) => sum + u.rows, 0);
      preview.destructive = preview.rows > 0;
      return preview;
    }
  }
}

/**
 * Smallest stored value that overflows `NUMERIC(18, d)` after the conversion.
 * SQLite stores decimals as integers scaled by `10^d`; Postgres stores them as is.
 */
function rescaleLimit(dialect: Database["dialect"], from: ColumnType, to: ColumnType): string {
  const toDecimals = to.kind === "decimal" ? to.decimals : 0;
  const fromDecimals = from.kind === "decimal" ? from.decimals : 0;
  const digits =
    dialect === "sqlite"
      ? DECIMAL_PRECISION - toDecimals + fromDecimals
      : DECIMAL_PRECISION - toDecimals;
  return `1${"0".repeat(digits)}`;
}

/** A stored number, read as text, as the API shows it. */
function apiValue(dialect: Database["dialect"], type: ColumnType, text: string): string {
  if (type.kind === "decimal") {
    return dialect === "sqlite"
      ? unscaleDecimal(BigInt(text), type.decimals)
      : unscaleDecimal(scaleDecimal(text, type.decimals), type.decimals);
  }
  return text;
}

function fieldOf(step: MigrationStep): string {
  return "field" in step ? step.field : step.table.field.join(".");
}

/** Maps the names a plan uses to the names in the database before the plan runs. */
class CurrentNames {
  private readonly tables = new Map<string, string>();
  private readonly columns = new Map<string, string>();
  private readonly created = new Set<string>();

  table(name: string): string {
    return this.tables.get(name) ?? name;
  }

  column(table: string, name: string): string {
    return this.columns.get(`${table}.${name}`) ?? name;
  }

  isNew(table: string): boolean {
    return this.created.has(table);
  }

  apply(step: MigrationStep): void {
    if (step.op === "createTable") this.created.add(step.table.name);
    if (step.op === "moveToJoinTable") this.created.add(step.join.name);
    if (step.op === "renameTable") {
      this.tables.set(step.to, this.table(step.from));
      for (const [key, value] of this.columns) {
        if (key.startsWith(`${step.from}.`)) {
          this.columns.set(`${step.to}.${key.slice(step.from.length + 1)}`, value);
        }
      }
    }
    if (step.op === "renameColumn") {
      this.columns.set(`${step.table}.${step.to}`, this.column(step.table, step.from));
    }
  }
}
