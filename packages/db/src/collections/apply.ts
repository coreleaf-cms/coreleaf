import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  type Collection,
  CollectionSchema,
  type Singleton,
  SingletonSchema,
} from "@coreleaf/schema";
import type { Sql, TransactionSql } from "postgres";
import { type Database, type DrizzleHandle, drizzleOf } from "../database.ts";
import { sqliteLiteral, sqliteType } from "../dialects/sqlite/ddl.ts";
import { select } from "../internal/raw.ts";
import { numbered } from "../session.ts";
import { uuidv7 } from "../uuid.ts";
import { createIndexes, createTable, quote } from "./ddl.ts";
import { describeCollection, describeSingleton } from "./describe.ts";
import { definitionHash } from "./hash.ts";
import { collectionTableName, singletonTableName } from "./names.ts";
import type { MigrationPlan } from "./plan.ts";
import { type MigrationPreview, previewMigration } from "./preview.ts";
import { type Statement, stepStatements } from "./statements.ts";
import type { TableDescription, TableSet } from "./types.ts";

/** Where a destructive migration left its copy of the data (ADR 0007). */
export type SnapshotReference =
  | { dialect: "sqlite"; file: string }
  | { dialect: "postgres"; schema: string; tables: { table: string; copy: string }[] };

/**
 * Whether a snapshot's data is still there: a SQLite copy is a file, which a
 * restored backup does not bring back (ADR 0060); a Postgres copy is in the
 * database.
 */
export function snapshotAvailable(snapshot: SnapshotReference | null): boolean {
  if (snapshot === null) return false;
  return snapshot.dialect === "postgres" || existsSync(snapshot.file);
}

export interface ApplyOptions {
  /** Confirms the destructive steps of the plan, as shown by its dry run. */
  confirm?: boolean | undefined;
  /** Who applies the migration (a user id), stored in the history. */
  appliedBy?: string | undefined;
  /** Where the definition comes from. Default: `runtime`. */
  source?: DefinitionSource | undefined;
  /** The plugin that declares it: required with `source: "plugin"`, never otherwise (ADR 0044). */
  owner?: string | undefined;
  /** SQLite: folder for snapshot files. Default: `snapshots/` next to the database file. */
  snapshotDirectory?: string | undefined;
  /** Snapshots to keep; older ones are deleted after a successful migration. Default: 5. */
  keepSnapshots?: number | undefined;
}

export type ApplyResult =
  | { status: "unchanged" }
  | { status: "needsConfirmation"; preview: MigrationPreview }
  | { status: "notApplicable"; preview: MigrationPreview }
  | {
      status: "applied";
      migrationId: string;
      preview: MigrationPreview;
      snapshot: SnapshotReference | null;
    };

/** Where a definition comes from: `cms.config.ts`, the admin, or a plugin (ADR 0044). */
export type DefinitionSource = "code" | "runtime" | "plugin";

export function definitionSourceOf(value: string): DefinitionSource {
  return value === "code" || value === "plugin" ? value : "runtime";
}

export interface StoredDefinition {
  definition: unknown;
  hash: string;
  source: DefinitionSource;
  /** The plugin that declares it, when `source` is `plugin`. */
  owner: string | null;
}

export const DEFAULT_KEEP_SNAPSHOTS = 5;
const SNAPSHOT_SCHEMA = "cms_snapshots";
const REBUILD_TABLE = "cms_tmp_rebuild";
const LOCK_KEY = "cms_schema_migrations";

const definitionTable = (kind: MigrationPlan["kind"]) =>
  kind === "collection" ? "cms_collections" : "cms_singletons";

/** The last applied definition of a collection or singleton, or `null`. */
export async function readDefinition(
  database: Database,
  kind: MigrationPlan["kind"],
  slug: string,
): Promise<StoredDefinition | null> {
  const [row] = await select<{
    definition: unknown;
    hash: string;
    source: string;
    owner: string | null;
  }>(
    database,
    `select definition, hash, source, owner from ${definitionTable(kind)} where slug = '${slug.replaceAll("'", "''")}'`,
  );
  if (row === undefined) return null;
  return {
    definition: typeof row.definition === "string" ? JSON.parse(row.definition) : row.definition,
    hash: row.hash,
    source: definitionSourceOf(row.source),
    owner: row.owner ?? null,
  };
}

/**
 * Applies a plan (ADR 0007): dry run, confirmation of destructive steps,
 * snapshot, then every step in one transaction under a migration lock, with
 * the history record and the definition store updated in the same transaction.
 */
export async function applyMigration(
  database: Database,
  plan: MigrationPlan,
  options: ApplyOptions = {},
): Promise<ApplyResult> {
  if (plan.steps.length === 0 && plan.previousHash === plan.nextHash)
    return { status: "unchanged" };
  const preview = await previewMigration(database, plan);
  if (!preview.applicable) return { status: "notApplicable", preview };
  if (preview.destructive && options.confirm !== true) {
    return { status: "needsConfirmation", preview };
  }
  const handle = drizzleOf(database);
  const migrationId = uuidv7();
  const context: Context = {
    plan,
    preview,
    migrationId,
    options,
    finalTables: finalTables(plan),
  };
  const snapshot =
    handle.dialect === "sqlite"
      ? await handle.queue(() => applySqlite(handle, context))
      : await applyPostgres(handle.client, context);
  await pruneSnapshots(database, options.keepSnapshots ?? DEFAULT_KEEP_SNAPSHOTS);
  return { status: "applied", migrationId, preview, snapshot };
}

interface Context {
  plan: MigrationPlan;
  preview: MigrationPreview;
  migrationId: string;
  options: ApplyOptions;
  finalTables: Map<string, TableDescription>;
}

function finalTables(plan: MigrationPlan): Map<string, TableDescription> {
  if (plan.next === null) return new Map();
  const set: TableSet =
    plan.kind === "collection"
      ? describeCollection(plan.next as Collection)
      : describeSingleton(plan.next as Singleton);
  return new Map(set.tables.map((t) => [t.name, t]));
}

/** Tables whose names or column names changed: their index and constraint names are recomputed. */
function renamedTables(plan: MigrationPlan): Set<string> {
  const tables = new Set<string>();
  for (const step of plan.steps) {
    if (step.op === "renameTable") tables.add(step.to);
    if (step.op === "renameColumn") tables.add(step.table);
  }
  return tables;
}

/**
 * Compare the stored definition under today's schema. Additive defaults may
 * change its parsed hash after an upgrade without a concurrent edit. Verify
 * the original hash too: an inconsistent stored row must never be accepted.
 */
function matchesPrevious(
  plan: MigrationPlan,
  stored: { hash: string; definition: unknown } | undefined,
): boolean {
  if (stored === undefined) return plan.previousHash === null;
  const definition: unknown =
    typeof stored.definition === "string" ? JSON.parse(stored.definition) : stored.definition;
  if (definitionHash(definition) !== stored.hash) return false;
  if (stored.hash === plan.previousHash) return true;
  const parsed =
    plan.kind === "collection"
      ? CollectionSchema.safeParse(definition)
      : SingletonSchema.safeParse(definition);
  return parsed.success && definitionHash(parsed.data) === plan.previousHash;
}

function staleHashError(plan: MigrationPlan, stored: string | null): Error {
  return new Error(
    `The definition of "${plan.slug}" changed since the plan was made (expected ${plan.previousHash ?? "none"}, found ${stored ?? "none"}): plan again`,
  );
}

// --- SQLite --------------------------------------------------------------

/**
 * Runs synchronously on the connection, so no other query can interleave with
 * the transaction. Foreign keys are off while tables are rebuilt (they cannot
 * change inside a transaction) and checked before the commit.
 */
function applySqlite(
  handle: Extract<DrizzleHandle, { dialect: "sqlite" }>,
  context: Context,
): SnapshotReference | null {
  const { client } = handle;
  const { plan, preview, migrationId } = context;
  const exec = (statement: Statement) =>
    client.prepare(statement.text).run(...(statement.params as SQLInputValue[]));

  let snapshot: SnapshotReference | null = null;
  if (preview.destructive) {
    const directory =
      context.options.snapshotDirectory ??
      (handle.file === ":memory:" ? undefined : join(dirname(handle.file), "snapshots"));
    if (directory === undefined) {
      throw new Error("An in-memory database needs a snapshotDirectory for destructive migrations");
    }
    mkdirSync(directory, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    const file = join(directory, `${stamp}-${migrationId}.db`);
    client.prepare("VACUUM INTO ?").run(file);
    snapshot = { dialect: "sqlite", file };
  }

  const rebuild = new Set<string>();
  client.exec("PRAGMA foreign_keys = OFF");
  client.exec("BEGIN IMMEDIATE");
  try {
    const stored = client
      .prepare(`SELECT hash, definition FROM ${definitionTable(plan.kind)} WHERE slug = ?`)
      .get(plan.slug) as { hash: string; definition: unknown } | undefined;
    if (!matchesPrevious(plan, stored)) throw staleHashError(plan, stored?.hash ?? null);

    for (const step of plan.steps) {
      const result = stepStatements("sqlite", step);
      for (const statement of result.statements) exec(statement);
      if (result.rebuild !== undefined) rebuild.add(result.rebuild);
    }
    for (const name of rebuild) rebuildSqliteTable(client, finalTable(context, name));
    for (const name of renamedTables(plan)) {
      if (rebuild.has(name)) continue;
      const table = context.finalTables.get(name);
      if (table === undefined) continue;
      const indexes = client.prepare(`PRAGMA index_list(${quote(name)})`).all() as {
        name: string;
        origin: string;
      }[];
      for (const index of indexes) {
        if (index.origin === "c") client.exec(`DROP INDEX ${quote(index.name)}`);
      }
      for (const statement of createIndexes(table)) client.exec(statement);
    }
    const violations = client.prepare("PRAGMA foreign_key_check").all();
    if (violations.length > 0) {
      throw new Error(`The migration breaks ${violations.length} foreign key reference(s)`);
    }
    for (const statement of bookkeeping("sqlite", context, snapshot)) exec(statement);
    client.exec("COMMIT");
  } catch (error) {
    client.exec("ROLLBACK");
    if (snapshot?.dialect === "sqlite") rmSync(snapshot.file, { force: true });
    throw error;
  } finally {
    client.exec("PRAGMA foreign_keys = ON");
  }
  return snapshot;
}

/** The 12-step table rebuild of SQLite, to the table's final description. */
export function rebuildSqliteTable(client: DatabaseSync, table: TableDescription): void {
  const columns = table.columns.map((c) => quote(c.name)).join(", ");
  client.exec(createTable({ ...table, name: REBUILD_TABLE }, sqliteType, sqliteLiteral));
  client.exec(
    `INSERT INTO ${quote(REBUILD_TABLE)} (${columns}) SELECT ${columns} FROM ${quote(table.name)}`,
  );
  client.exec(`DROP TABLE ${quote(table.name)}`);
  client.exec(`ALTER TABLE ${quote(REBUILD_TABLE)} RENAME TO ${quote(table.name)}`);
  for (const statement of createIndexes(table)) client.exec(statement);
}

// --- Postgres ------------------------------------------------------------

async function applyPostgres(client: Sql, context: Context): Promise<SnapshotReference | null> {
  const { plan, preview, migrationId } = context;
  let snapshot: SnapshotReference | null = null;
  await client.begin(async (tx) => {
    const exec = (statement: Statement) =>
      tx.unsafe(numbered(statement.text), statement.params as never[]);
    await tx.unsafe("SELECT pg_advisory_xact_lock(hashtext($1))", [LOCK_KEY]);
    const [stored] = await tx.unsafe<{ hash: string; definition: unknown }[]>(
      `SELECT hash, definition FROM ${definitionTable(plan.kind)} WHERE slug = $1`,
      [plan.slug],
    );
    if (!matchesPrevious(plan, stored)) throw staleHashError(plan, stored?.hash ?? null);

    if (preview.destructive) {
      const tables = [
        ...new Set(
          preview.steps
            .filter((s) => s.destructive && s.existingTable !== undefined)
            .map((s) => s.existingTable as string),
        ),
      ];
      const prefix = `m${migrationId.replaceAll("-", "").slice(-12)}`;
      const copies = tables.map((table, i) => ({ table, copy: `${prefix}_${i}` }));
      await tx.unsafe(`CREATE SCHEMA IF NOT EXISTS ${quote(SNAPSHOT_SCHEMA)}`);
      for (const { table, copy } of copies) {
        await tx.unsafe(
          `CREATE TABLE ${quote(SNAPSHOT_SCHEMA)}.${quote(copy)} AS TABLE ${quote(table)}`,
        );
      }
      snapshot = { dialect: "postgres", schema: SNAPSHOT_SCHEMA, tables: copies };
    }

    for (const step of plan.steps) {
      for (const statement of stepStatements("postgres", step).statements) await exec(statement);
    }
    for (const name of renamedTables(plan)) {
      const table = context.finalTables.get(name);
      if (table !== undefined) await renamePostgresConstraints(tx, table);
    }
    for (const statement of bookkeeping("postgres", context, snapshot)) await exec(statement);
  });
  return snapshot;
}

/** Gives the primary key, foreign keys and indexes of a renamed table their computed names. */
async function renamePostgresConstraints(tx: TransactionSql, table: TableDescription) {
  const columnsOf = `array_to_string(array(select a.attname from unnest(%KEYS%) with ordinality k(n, o) join pg_attribute a on a.attrelid = %REL% and a.attnum = k.n order by k.o), ',')`;
  const constraints = await tx.unsafe<{ name: string; type: string; columns: string }[]>(
    `select c.conname as name, c.contype as type, ${columnsOf.replace("%KEYS%", "c.conkey").replace("%REL%", "c.conrelid")} as columns from pg_constraint c where c.conrelid = $1::regclass and c.contype in ('p', 'f')`,
    [table.name],
  );
  const wanted = [
    { type: "p", name: table.primaryKey.name, columns: table.primaryKey.columns.join(",") },
    ...table.foreignKeys.map((fk) => ({ type: "f", name: fk.name, columns: fk.columns.join(",") })),
  ];
  for (const constraint of constraints) {
    const match = wanted.find(
      (w) => w.type === constraint.type && w.columns === constraint.columns,
    );
    if (match !== undefined && match.name !== constraint.name) {
      await tx.unsafe(
        `ALTER TABLE ${quote(table.name)} RENAME CONSTRAINT ${quote(constraint.name)} TO ${quote(match.name)}`,
      );
    }
  }
  const indexes = await tx.unsafe<{ name: string; columns: string }[]>(
    `select i.relname as name, ${columnsOf.replace("%KEYS%", "x.indkey::int2[]").replace("%REL%", "x.indrelid")} as columns from pg_index x join pg_class i on i.oid = x.indexrelid where x.indrelid = $1::regclass and not x.indisprimary`,
    [table.name],
  );
  for (const index of indexes) {
    const match = table.indexes.find((i) => i.columns.join(",") === index.columns);
    if (match !== undefined && match.name !== index.name) {
      await tx.unsafe(`ALTER INDEX ${quote(index.name)} RENAME TO ${quote(match.name)}`);
    }
  }
}

// --- History, definition store and snapshot retention ---------------------

function bookkeeping(
  dialect: Database["dialect"],
  context: Context,
  snapshot: SnapshotReference | null,
): Statement[] {
  const { plan, migrationId, options } = context;
  const sqlite = dialect === "sqlite";
  const now = sqlite ? Date.now() : new Date().toISOString();
  const json = sqlite ? "?" : "cast(? AS text)::jsonb";
  const time = sqlite ? "?" : "cast(? AS timestamptz)";
  const table = definitionTable(plan.kind);
  const statements: Statement[] = [
    {
      text: `INSERT INTO cms_schema_migrations (id, target_kind, target_slug, from_hash, to_hash, plan, snapshot, applied_by, applied_at) VALUES (?, ?, ?, ?, ?, ${json}, ?, ?, ${time})`,
      params: [
        migrationId,
        plan.kind,
        plan.slug,
        plan.previousHash,
        plan.nextHash,
        JSON.stringify({ steps: plan.steps }),
        snapshot === null ? null : JSON.stringify(snapshot),
        options.appliedBy ?? null,
        now,
      ],
    },
  ];
  // Media used inside rich text follows its column (cms_content_media). The
  // deletes are explicit: SQLite migrates with foreign keys off.
  const mainTable =
    plan.kind === "collection" ? collectionTableName(plan.slug) : singletonTableName(plan.slug);
  const scope =
    plan.kind === "collection"
      ? "entry_id IN (SELECT id FROM cms_entries WHERE collection = ?)"
      : "singleton = ?";
  for (const step of plan.steps) {
    if (step.op === "renameColumn" && step.table === mainTable) {
      statements.push({
        text: `UPDATE cms_content_media SET column_name = ? WHERE column_name = ? AND ${scope}`,
        params: [step.to, step.from, plan.slug],
      });
    }
    if (step.op === "dropColumn" && step.table === mainTable) {
      statements.push({
        text: `DELETE FROM cms_content_media WHERE column_name = ? AND ${scope}`,
        params: [step.column, plan.slug],
      });
    }
  }
  if (plan.next === null) {
    statements.push({ text: `DELETE FROM cms_content_media WHERE ${scope}`, params: [plan.slug] });
    if (plan.kind === "collection") {
      statements.push({
        text: "DELETE FROM cms_slug_history WHERE subject_type = 'entry' AND subject_id IN (SELECT id FROM cms_entries WHERE collection = ?)",
        params: [plan.slug],
      });
      // Rows that point to the entries; their cascades do not run with foreign keys off.
      for (const dependent of ["cms_revisions", "cms_routes", "cms_entry_terms"]) {
        statements.push({
          text: `DELETE FROM ${dependent} WHERE entry_id IN (SELECT id FROM cms_entries WHERE collection = ?)`,
          params: [plan.slug],
        });
      }
      statements.push({
        text: "DELETE FROM cms_entries WHERE collection = ?",
        params: [plan.slug],
      });
      // Its archive page (ADR 0027).
      statements.push({
        text: "DELETE FROM cms_routes WHERE kind = 'archive' AND collection = ?",
        params: [plan.slug],
      });
    }
    statements.push({ text: `DELETE FROM ${table} WHERE slug = ?`, params: [plan.slug] });
  } else {
    statements.push({
      text: `INSERT INTO ${table} (slug, definition, hash, source, owner, created_at, updated_at) VALUES (?, ${json}, ?, ?, ?, ${time}, ${time}) ON CONFLICT (slug) DO UPDATE SET definition = excluded.definition, hash = excluded.hash, source = excluded.source, owner = excluded.owner, updated_at = excluded.updated_at`,
      params: [
        plan.slug,
        JSON.stringify(plan.next),
        plan.nextHash,
        options.source ?? "runtime",
        options.source === "plugin" ? (options.owner ?? null) : null,
        now,
        now,
      ],
    });
  }
  return statements;
}

/** Deletes the snapshots beyond the newest `keep` and clears their references. */
async function pruneSnapshots(database: Database, keep: number): Promise<void> {
  const rows = await select<{ id: string; snapshot: string }>(
    database,
    "select id, snapshot from cms_schema_migrations where snapshot is not null order by applied_at desc, id desc",
  );
  const handle = drizzleOf(database);
  for (const row of rows.slice(Math.max(keep, 0))) {
    const reference = JSON.parse(row.snapshot) as SnapshotReference;
    if (reference.dialect === "sqlite") rmSync(reference.file, { force: true });
    if (handle.dialect === "postgres" && reference.dialect === "postgres") {
      for (const { copy } of reference.tables) {
        await handle.client.unsafe(
          `DROP TABLE IF EXISTS ${quote(reference.schema)}.${quote(copy)}`,
        );
      }
    }
    const { id } = row;
    if (handle.dialect === "sqlite") {
      const { client } = handle;
      await handle.queue(() =>
        client.prepare("UPDATE cms_schema_migrations SET snapshot = NULL WHERE id = ?").run(id),
      );
    } else {
      await handle.client.unsafe("UPDATE cms_schema_migrations SET snapshot = NULL WHERE id = $1", [
        id,
      ]);
    }
  }
}

function finalTable(context: Context, name: string): TableDescription {
  const table = context.finalTables.get(name);
  if (table === undefined) throw new Error(`Table "${name}" is not in the next definition`);
  return table;
}
