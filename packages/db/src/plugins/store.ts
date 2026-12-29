import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SQLInputValue } from "node:sqlite";
import { pluginTableName } from "@coreleaf/schema/manifests";
import { rebuildSqliteTable, type SnapshotReference } from "../collections/apply.ts";
import { quote } from "../collections/ddl.ts";
import { definitionHash } from "../collections/hash.ts";
import { isDestructiveStep, type MigrationStep } from "../collections/plan.ts";
import { stepStatements } from "../collections/statements.ts";
import type { TableDescription } from "../collections/types.ts";
import { type Database, drizzleOf } from "../database.ts";
import { postgresCreateTable } from "../dialects/postgres/ddl.ts";
import { sqliteCreateTable } from "../dialects/sqlite/ddl.ts";
import { executorOf, numbered } from "../session.ts";
import { uuidv7 } from "../uuid.ts";
import { describePluginTables, type PluginTables, parsePluginTables } from "./describe.ts";
import { type PluginTablesPlan, parentsFirst, planPluginTables, pluginTablesHash } from "./plan.ts";
import { pluginSegment } from "./segment.ts";

type Dialect = Database["dialect"];

export const PLUGIN_STATUSES = ["inactive", "active", "uninstalled"] as const;
export type PluginStatus = (typeof PLUGIN_STATUSES)[number];

/** A plugin as the core records it (ADR 0033): installed once, it keeps its row. */
export interface InstalledPlugin {
  name: string;
  /** Its tables are `cms_p_<segment>_<table>`, for good (ADR 0035). */
  segment: string;
  /** The namespace of its blocks' types, once it declared blocks (ADR 0036); fixed for good. */
  namespace: string | null;
  version: string;
  status: PluginStatus;
  /** The permissions the admin approved, as `plugin.json` declares them; null before approval. */
  approvedPermissions: unknown;
  /** The declaration applied to the database. */
  tables: PluginTables;
  installedAt: string;
  updatedAt: string;
}

interface PluginRow {
  name: string;
  segment: string;
  namespace: string | null;
  version: string;
  status: string;
  approved_permissions: unknown;
  tables: unknown;
  installed_at: unknown;
  updated_at: unknown;
}

const PLUGIN_COLUMNS =
  "name, segment, namespace, version, status, approved_permissions, tables, installed_at, updated_at";

const json = (dialect: Dialect, value: unknown): unknown =>
  dialect === "sqlite" && typeof value === "string" ? JSON.parse(value) : value;

const time = (value: unknown): string =>
  new Date(
    typeof value === "bigint" ? Number(value) : (value as number | string | Date),
  ).toISOString();

const now = (dialect: Dialect): unknown =>
  dialect === "sqlite" ? Date.now() : new Date().toISOString();

/** A JSON parameter: Postgres casts it from text, so jsonb is not encoded twice. */
const jsonParam = (dialect: Dialect) => (dialect === "postgres" ? "cast(? AS text)::jsonb" : "?");

function toPlugin(dialect: Dialect, row: PluginRow): InstalledPlugin {
  return {
    name: row.name,
    segment: row.segment,
    namespace: row.namespace,
    version: row.version,
    status: row.status as PluginStatus,
    approvedPermissions: json(dialect, row.approved_permissions) ?? null,
    tables: parsePluginTables(json(dialect, row.tables) as PluginTables),
    installedAt: time(row.installed_at),
    updatedAt: time(row.updated_at),
  };
}

/** The recorded plugin, or `null` when it was never installed. */
export async function getPlugin(database: Database, name: string): Promise<InstalledPlugin | null> {
  const ex = executorOf(database);
  const [row] = await ex.all<PluginRow>(
    `SELECT ${PLUGIN_COLUMNS} FROM cms_plugins WHERE name = ?`,
    [name],
  );
  return row === undefined ? null : toPlugin(ex.dialect, row);
}

/** Every plugin ever installed, by name. */
export async function listPlugins(database: Database): Promise<InstalledPlugin[]> {
  const ex = executorOf(database);
  const rows = await ex.all<PluginRow>(`SELECT ${PLUGIN_COLUMNS} FROM cms_plugins ORDER BY name`);
  return rows.map((row) => toPlugin(ex.dialect, row));
}

/**
 * Records a plugin as installed (inactive), assigning its table segment the
 * first time (ADR 0035). Installing again a plugin that was uninstalled keeps
 * its segment and its tables.
 */
export async function installPlugin(
  database: Database,
  plugin: { name: string; version: string },
): Promise<InstalledPlugin> {
  const existing = await getPlugin(database, plugin.name);
  const ex = executorOf(database);
  if (existing !== null) {
    if (existing.status === "uninstalled") {
      await ex.run("UPDATE cms_plugins SET status = 'inactive', updated_at = ? WHERE name = ?", [
        now(ex.dialect),
        plugin.name,
      ]);
    }
    return (await getPlugin(database, plugin.name)) as InstalledPlugin;
  }
  const taken = await ex.all<{ segment: string }>("SELECT segment FROM cms_plugins");
  const segment = pluginSegment(
    plugin.name,
    taken.map((row) => row.segment),
  );
  const at = now(ex.dialect);
  await ex.run(
    `INSERT INTO cms_plugins (name, segment, version, status, tables, installed_at, updated_at) VALUES (?, ?, ?, 'inactive', ${jsonParam(ex.dialect)}, ?, ?)`,
    [plugin.name, segment, plugin.version, "{}", at, at],
  );
  return (await getPlugin(database, plugin.name)) as InstalledPlugin;
}

/** Why a namespace cannot be the plugin's (ADR 0036). */
export type NamespaceClaim =
  | { status: "claimed" }
  | { status: "taken"; by: string }
  | { status: "fixed"; namespace: string };

/**
 * Gives an installed plugin the namespace its manifest declares: the first
 * time it declares one, if no other package holds it. Once set it never
 * changes, so documents stay portable between sites.
 */
export async function claimPluginNamespace(
  database: Database,
  name: string,
  namespace: string,
): Promise<NamespaceClaim> {
  const ex = executorOf(database);
  const [holder] = await ex.all<{ name: string }>(
    "SELECT name FROM cms_plugins WHERE namespace = ?",
    [namespace],
  );
  if (holder !== undefined && holder.name !== name) return { status: "taken", by: holder.name };
  const plugin = await getPlugin(database, name);
  if (plugin === null) throw new Error(`The plugin "${name}" is not installed`);
  if (plugin.namespace !== null && plugin.namespace !== namespace) {
    return { status: "fixed", namespace: plugin.namespace };
  }
  if (plugin.namespace === null) {
    await ex.run("UPDATE cms_plugins SET namespace = ?, updated_at = ? WHERE name = ?", [
      namespace,
      now(ex.dialect),
      name,
    ]);
  }
  return { status: "claimed" };
}

/** Sets a plugin's status; deactivating and uninstalling never touch its tables (ADR 0035). */
export async function setPluginStatus(
  database: Database,
  name: string,
  status: PluginStatus,
): Promise<void> {
  const ex = executorOf(database);
  const changed = await ex.run("UPDATE cms_plugins SET status = ?, updated_at = ? WHERE name = ?", [
    status,
    now(ex.dialect),
    name,
  ]);
  if (changed === 0) throw new Error(`The plugin "${name}" is not installed`);
}

/** Records the permissions an admin approved, as the manifest declares them (ADR 0034). */
export async function approvePluginPermissions(
  database: Database,
  name: string,
  permissions: unknown,
): Promise<void> {
  const ex = executorOf(database);
  const changed = await ex.run(
    `UPDATE cms_plugins SET approved_permissions = ${jsonParam(ex.dialect)}, updated_at = ? WHERE name = ?`,
    [JSON.stringify(permissions), now(ex.dialect), name],
  );
  if (changed === 0) throw new Error(`The plugin "${name}" is not installed`);
}

// ---------------------------------------------------------------------------
// Dry run
// ---------------------------------------------------------------------------

export interface PluginStepPreview {
  step: MigrationStep;
  destructive: boolean;
  /** Rows the step removes or rewrites; 0 for additions. */
  rows: number;
}

/** What applying a declaration would do (ADR 0035), without changing anything. */
export interface PluginTablesPreview {
  plugin: string;
  fromVersion: string;
  toVersion: string;
  plan: PluginTablesPlan;
  steps: PluginStepPreview[];
  /** True when applying needs an explicit confirmation. */
  destructive: boolean;
  /** Why the plan cannot be applied. */
  problems: string[];
  applicable: boolean;
}

async function countRows(database: Database, table: string, column?: string): Promise<number> {
  const where = column === undefined ? "" : ` WHERE ${quote(column)} IS NOT NULL`;
  const [row] = await executorOf(database).all<{ n: unknown }>(
    `SELECT count(*) AS n FROM ${quote(table)}${where}`,
  );
  return Number(row?.n ?? 0);
}

async function existingTables(database: Database, names: string[]): Promise<string[]> {
  if (names.length === 0) return [];
  const ex = executorOf(database);
  const marks = names.map(() => "?").join(", ");
  const rows =
    ex.dialect === "sqlite"
      ? await ex.all<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${marks})`,
          names,
        )
      : await ex.all<{ name: string }>(
          `SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename IN (${marks})`,
          names,
        );
  return rows.map((row) => row.name);
}

/**
 * The dry run of moving a plugin's tables to `tables` (ADR 0035): the steps,
 * the rows each removes, and what stops the plan.
 */
export async function previewPluginTables(
  database: Database,
  name: string,
  target: { version: string; tables: PluginTables },
): Promise<PluginTablesPreview> {
  const plugin = await getPlugin(database, name);
  if (plugin === null) throw new Error(`The plugin "${name}" is not installed`);
  const plan = planPluginTables(plugin.segment, plugin.tables, target.tables);
  const steps: PluginStepPreview[] = [];
  for (const step of plan.steps) {
    const destructive = isDestructiveStep(step) === true;
    let rows = 0;
    if (step.op === "dropTable") rows = await countRows(database, step.table);
    if (step.op === "dropColumn") rows = await countRows(database, step.table, step.column);
    steps.push({ step, destructive, rows });
  }
  const problems = plan.refusals.map((refusal) => refusal.message);
  const created = plan.steps.flatMap((step) =>
    step.op === "createTable" ? [step.table.name] : [],
  );
  for (const table of await existingTables(database, created)) {
    problems.push(`The table "${table}" already exists`);
  }
  return {
    plugin: name,
    fromVersion: plugin.version,
    toVersion: target.version,
    plan,
    steps,
    destructive: steps.some((step) => step.destructive),
    problems,
    applicable: problems.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Applying, restoring and dropping
// ---------------------------------------------------------------------------

interface Exec {
  dialect: Dialect;
  run(text: string, params?: unknown[]): Promise<void>;
  all<Row>(text: string, params?: unknown[]): Promise<Row[]>;
  /** SQLite only: rebuilds a table to its final description. */
  rebuild(table: TableDescription): void;
}

const LOCK_KEY = "cms_plugin_migrations";
const SNAPSHOT_SCHEMA = "cms_snapshots";
const ATTACHED = "cms_plugin_snapshot";

/**
 * Runs `work` in one transaction, with foreign keys checked at the end on
 * SQLite (they cannot be switched inside a transaction, and a table rebuild
 * needs them off). `attach` opens a SQLite file as `cms_plugin_snapshot`.
 */
async function inTransaction(
  database: Database,
  attach: string | null,
  work: (exec: Exec) => Promise<void>,
): Promise<void> {
  const handle = drizzleOf(database);
  if (handle.dialect === "postgres") {
    await handle.client.begin(async (tx) => {
      await tx.unsafe("SELECT pg_advisory_xact_lock(hashtext($1))", [LOCK_KEY]);
      await work({
        dialect: "postgres",
        run: async (text, params = []) => {
          await tx.unsafe(numbered(text), params as never[]);
        },
        all: async <Row>(text: string, params: unknown[] = []) =>
          [...(await tx.unsafe(numbered(text), params as never[]))] as Row[],
        rebuild: () => {
          throw new Error("Postgres never rebuilds a table");
        },
      });
    });
    return;
  }
  const { client } = handle;
  const values = (params: unknown[]) =>
    params.map((v) => (v === undefined ? null : v)) as SQLInputValue[];
  await handle.queue(async () => {
    if (attach !== null) client.prepare(`ATTACH DATABASE ? AS ${ATTACHED}`).run(attach);
    client.exec("PRAGMA foreign_keys = OFF");
    client.exec("BEGIN IMMEDIATE");
    try {
      await work({
        dialect: "sqlite",
        run: async (text, params = []) => {
          client.prepare(text).run(...values(params));
        },
        all: async <Row>(text: string, params: unknown[] = []) =>
          client.prepare(text).all(...values(params)) as Row[],
        rebuild: (table) => rebuildSqliteTable(client, table),
      });
      const violations = client.prepare("PRAGMA main.foreign_key_check").all();
      if (violations.length > 0) {
        throw new Error(`The change breaks ${violations.length} foreign key reference(s)`);
      }
      client.exec("COMMIT");
    } catch (error) {
      client.exec("ROLLBACK");
      throw error;
    } finally {
      client.exec("PRAGMA foreign_keys = ON");
      if (attach !== null) client.exec(`DETACH DATABASE ${ATTACHED}`);
    }
  });
}

export interface PluginTablesOptions {
  /** Confirms the destructive steps, as the dry run shows them. */
  confirm?: boolean | undefined;
  /** The user applying the change, for the history. */
  appliedBy?: string | null | undefined;
  /** SQLite: folder for snapshot files. Default: `snapshots/` next to the database file. */
  snapshotDirectory?: string | undefined;
}

function sqliteSnapshotFile(database: Database, segment: string, id: string, directory?: string) {
  const handle = drizzleOf(database);
  if (handle.dialect !== "sqlite") throw new Error("Not a SQLite database");
  const folder =
    directory ?? (handle.file === ":memory:" ? undefined : join(dirname(handle.file), "snapshots"));
  if (folder === undefined) throw new Error("An in-memory database needs a snapshotDirectory");
  mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  return join(folder, `${stamp}-plugin-${segment}-${id}.db`);
}

/** Copies the tables into the snapshot, inside the transaction of the change. */
async function copyTables(
  exec: Exec,
  tables: TableDescription[],
  id: string,
  file: string | null,
): Promise<SnapshotReference> {
  if (exec.dialect === "sqlite") {
    for (const table of tables) {
      await exec.run(
        `CREATE TABLE ${ATTACHED}.${quote(table.name)} AS SELECT * FROM main.${quote(table.name)}`,
      );
    }
    return { dialect: "sqlite", file: file as string };
  }
  const prefix = `p${id.replaceAll("-", "").slice(-12)}`;
  const copies = tables.map((table, i) => ({ table: table.name, copy: `${prefix}_${i}` }));
  await exec.run(`CREATE SCHEMA IF NOT EXISTS ${quote(SNAPSHOT_SCHEMA)}`);
  for (const { table, copy } of copies) {
    await exec.run(
      `CREATE TABLE ${quote(SNAPSHOT_SCHEMA)}.${quote(copy)} AS TABLE ${quote(table)}`,
    );
  }
  return { dialect: "postgres", schema: SNAPSHOT_SCHEMA, tables: copies };
}

async function checkStored(exec: Exec, name: string, hash: string): Promise<void> {
  const [row] = await exec.all<{ tables: unknown }>(
    "SELECT tables FROM cms_plugins WHERE name = ?",
    [name],
  );
  if (row === undefined) throw new Error(`The plugin "${name}" is not installed`);
  const stored = pluginTablesHash(
    parsePluginTables(json(exec.dialect, row.tables) as PluginTables),
  );
  if (stored !== hash) {
    throw new Error(`The tables of "${name}" changed since the plan was made: plan again`);
  }
}

async function record(
  exec: Exec,
  entry: {
    id: string;
    plugin: string;
    kind: "migrate" | "restore" | "drop";
    fromVersion: string | null;
    toVersion: string;
    plan: unknown;
    previousTables: PluginTables;
    snapshot: SnapshotReference | null;
    appliedBy: string | null;
  },
): Promise<void> {
  const j = jsonParam(exec.dialect);
  await exec.run(
    `INSERT INTO cms_plugin_migrations (id, plugin, kind, from_version, to_version, plan_hash, plan, previous_tables, snapshot, applied_by, applied_at) VALUES (?, ?, ?, ?, ?, ?, ${j}, ${j}, ${j}, ?, ?)`,
    [
      entry.id,
      entry.plugin,
      entry.kind,
      entry.fromVersion,
      entry.toVersion,
      definitionHash(entry.plan),
      JSON.stringify(entry.plan),
      JSON.stringify(entry.previousTables),
      entry.snapshot === null ? null : JSON.stringify(entry.snapshot),
      entry.appliedBy,
      now(exec.dialect),
    ],
  );
}

async function setTables(
  exec: Exec,
  name: string,
  version: string,
  tables: PluginTables,
): Promise<void> {
  await exec.run(
    `UPDATE cms_plugins SET tables = ${jsonParam(exec.dialect)}, version = ?, updated_at = ? WHERE name = ?`,
    [JSON.stringify(tables), version, now(exec.dialect), name],
  );
}

function discardSnapshot(snapshot: SnapshotReference | null): void {
  if (snapshot?.dialect === "sqlite") rmSync(snapshot.file, { force: true });
}

export type PluginTablesResult =
  | { status: "applied"; migrationId: string | null; snapshot: SnapshotReference | null }
  | { status: "notApplicable" | "needsConfirmation"; preview: PluginTablesPreview };

/**
 * Applies the dry run (ADR 0035): the tables move to the new declaration in
 * one transaction, after a copy of the plugin's existing tables; the history
 * records it. A plan made against tables that changed since is refused.
 */
export async function applyPluginTables(
  database: Database,
  preview: PluginTablesPreview,
  options: PluginTablesOptions = {},
): Promise<PluginTablesResult> {
  if (!preview.applicable) return { status: "notApplicable", preview };
  if (preview.destructive && options.confirm !== true) {
    return { status: "needsConfirmation", preview };
  }
  const { plan } = preview;
  const id = uuidv7();
  const existing = describePluginTables(plan.segment, plan.previous);
  const copied = plan.steps.length > 0 && existing.length > 0;
  const file =
    copied && database.dialect === "sqlite"
      ? sqliteSnapshotFile(database, plan.segment, id, options.snapshotDirectory)
      : null;
  const finalTables = describePluginTables(plan.segment, plan.next);
  let snapshot: SnapshotReference | null = null;
  try {
    await inTransaction(database, file, async (exec) => {
      await checkStored(exec, preview.plugin, plan.previousHash);
      if (copied) snapshot = await copyTables(exec, existing, id, file);
      const rebuild = new Set<string>();
      for (const step of plan.steps) {
        const result = stepStatements(exec.dialect, step);
        for (const statement of result.statements) await exec.run(statement.text, statement.params);
        if (result.rebuild !== undefined) rebuild.add(result.rebuild);
      }
      for (const name of rebuild) {
        const table = finalTables.find((t) => t.name === name);
        if (table !== undefined) exec.rebuild(table);
      }
      await setTables(exec, preview.plugin, preview.toVersion, plan.next);
      if (plan.steps.length > 0) {
        await record(exec, {
          id,
          plugin: preview.plugin,
          kind: "migrate",
          fromVersion: preview.fromVersion,
          toVersion: preview.toVersion,
          plan: { steps: plan.steps, previousHash: plan.previousHash, nextHash: plan.nextHash },
          previousTables: plan.previous,
          snapshot,
          appliedBy: options.appliedBy ?? null,
        });
      }
    });
  } catch (error) {
    discardSnapshot(file === null ? null : { dialect: "sqlite", file });
    throw error;
  }
  if (snapshot !== null) await prunePluginSnapshots(database, preview.plugin);
  return { status: "applied", migrationId: plan.steps.length > 0 ? id : null, snapshot };
}

/** A change of a plugin's tables, from the history. */
export interface PluginTablesChange {
  id: string;
  plugin: string;
  kind: "migrate" | "restore" | "drop";
  fromVersion: string | null;
  toVersion: string;
  previousTables: PluginTables;
  snapshot: SnapshotReference | null;
  appliedBy: string | null;
  appliedAt: string;
}

/** The history of a plugin's tables, newest first. */
export async function pluginTablesHistory(
  database: Database,
  name: string,
): Promise<PluginTablesChange[]> {
  const ex = executorOf(database);
  const rows = await ex.all<{
    id: string;
    plugin: string;
    kind: string;
    from_version: string | null;
    to_version: string;
    previous_tables: unknown;
    snapshot: unknown;
    applied_by: string | null;
    applied_at: unknown;
  }>(
    "SELECT id, plugin, kind, from_version, to_version, previous_tables, snapshot, applied_by, applied_at FROM cms_plugin_migrations WHERE plugin = ? ORDER BY applied_at DESC, id DESC",
    [name],
  );
  return rows.map((row) => ({
    id: row.id,
    plugin: row.plugin,
    kind: row.kind as PluginTablesChange["kind"],
    fromVersion: row.from_version,
    toVersion: row.to_version,
    previousTables: parsePluginTables(json(ex.dialect, row.previous_tables) as PluginTables),
    snapshot: (json(ex.dialect, row.snapshot) as SnapshotReference | null) ?? null,
    appliedBy: row.applied_by,
    appliedAt: time(row.applied_at),
  }));
}

function createStatements(dialect: Dialect, table: TableDescription): string[] {
  return dialect === "sqlite" ? sqliteCreateTable(table) : postgresCreateTable(table);
}

/** Copies of a plugin's tables kept at a time (ADR 0044): the newest two. */
export const PLUGIN_SNAPSHOTS_KEPT = 2;

/** A copy of a plugin's tables, from its history. */
export interface PluginSnapshot {
  migrationId: string;
  plugin: string;
  kind: PluginTablesChange["kind"];
  /** The version whose tables were copied. */
  version: string | null;
  takenAt: string;
  snapshot: SnapshotReference;
}

/** Every copy kept, newest first: for System (ADR 0044). */
export async function listPluginSnapshots(database: Database): Promise<PluginSnapshot[]> {
  const ex = executorOf(database);
  const rows = await ex.all<{
    id: string;
    plugin: string;
    kind: string;
    from_version: string | null;
    snapshot: unknown;
    applied_at: unknown;
  }>(
    "SELECT id, plugin, kind, from_version, snapshot, applied_at FROM cms_plugin_migrations WHERE snapshot IS NOT NULL ORDER BY applied_at DESC, id DESC",
  );
  return rows.map((row) => ({
    migrationId: row.id,
    plugin: row.plugin,
    kind: row.kind as PluginTablesChange["kind"],
    version: row.from_version,
    takenAt: time(row.applied_at),
    snapshot: json(ex.dialect, row.snapshot) as SnapshotReference,
  }));
}

/** Deletes a copy: its file or its tables, and the reference in the history. */
export async function deletePluginSnapshot(database: Database, migrationId: string): Promise<void> {
  const copy = (await listPluginSnapshots(database)).find((s) => s.migrationId === migrationId);
  if (copy === undefined) throw new Error(`No copy of a plugin's tables for ${migrationId}`);
  const { snapshot } = copy;
  const ex = executorOf(database);
  if (snapshot.dialect === "sqlite") rmSync(snapshot.file, { force: true });
  else if (ex.dialect === "postgres") {
    for (const { copy: table } of snapshot.tables) {
      await ex.run(`DROP TABLE IF EXISTS ${quote(snapshot.schema)}.${quote(table)}`);
    }
  }
  await ex.run("UPDATE cms_plugin_migrations SET snapshot = NULL WHERE id = ?", [migrationId]);
}

/** Keeps the newest copies of a plugin and deletes the older ones (ADR 0044). */
export async function prunePluginSnapshots(
  database: Database,
  name: string,
  keep = PLUGIN_SNAPSHOTS_KEPT,
): Promise<string[]> {
  const old = (await listPluginSnapshots(database))
    .filter((s) => s.plugin === name)
    .slice(Math.max(keep, 0));
  for (const copy of old) await deletePluginSnapshot(database, copy.migrationId);
  return old.map((copy) => copy.migrationId);
}

/**
 * Brings a plugin's tables back to the copy taken before a change (ADR 0035,
 * ADR 0044): its current tables are dropped, the previous declaration is
 * created again and the copied rows go back in. Only the plugin's tables are
 * touched; content created since stays.
 */
export async function restorePluginTables(
  database: Database,
  migrationId: string,
  options: { appliedBy?: string | null | undefined } = {},
): Promise<void> {
  const ex = executorOf(database);
  const [row] = await ex.all<{ plugin: string }>(
    "SELECT plugin FROM cms_plugin_migrations WHERE id = ?",
    [migrationId],
  );
  if (row === undefined) throw new Error(`No change ${migrationId} of a plugin's tables`);
  const change = (await pluginTablesHistory(database, row.plugin)).find(
    (c) => c.id === migrationId,
  );
  const plugin = await getPlugin(database, row.plugin);
  if (change === undefined || plugin === null) throw new Error(`No change ${migrationId}`);
  const { snapshot } = change;
  if (snapshot === null) throw new Error("This change kept no copy of the plugin's tables");
  if (snapshot.dialect !== database.dialect) throw new Error("The copy is of another database");
  const current = parentsFirst(describePluginTables(plugin.segment, plugin.tables));
  const restored = parentsFirst(describePluginTables(plugin.segment, change.previousTables));
  const id = uuidv7();
  await inTransaction(
    database,
    snapshot.dialect === "sqlite" ? snapshot.file : null,
    async (exec) => {
      await checkStored(exec, plugin.name, pluginTablesHash(plugin.tables));
      for (const table of [...current].reverse()) await exec.run(`DROP TABLE ${quote(table.name)}`);
      for (const table of restored) {
        for (const statement of createStatements(exec.dialect, table)) await exec.run(statement);
        const columns = table.columns.map((c) => quote(c.name)).join(", ");
        const source =
          snapshot.dialect === "sqlite"
            ? `${ATTACHED}.${quote(table.name)}`
            : `${quote(snapshot.schema)}.${quote(
                snapshot.tables.find((t) => t.table === table.name)?.copy ?? "",
              )}`;
        await exec.run(
          `INSERT INTO ${quote(table.name)} (${columns}) SELECT ${columns} FROM ${source}`,
        );
      }
      const version = change.fromVersion ?? plugin.version;
      await setTables(exec, plugin.name, version, change.previousTables);
      await record(exec, {
        id,
        plugin: plugin.name,
        kind: "restore",
        fromVersion: plugin.version,
        toVersion: version,
        plan: { restores: migrationId },
        previousTables: plugin.tables,
        snapshot: null,
        appliedBy: options.appliedBy ?? null,
      });
    },
  );
}

/** What restoring a copy loses: per table of the plugin, the rows written since it was taken. */
export interface PluginRestoreLoss {
  table: string;
  rows: number;
}

/**
 * Counts what restoring the copy of `migrationId` loses (ADR 0044): per
 * current table, the rows whose primary key is not in the copy, or all its
 * rows when the copy has no such table. Changes made since to rows the copy
 * holds are lost too; they are not counted.
 */
export async function previewPluginTablesRestore(
  database: Database,
  migrationId: string,
): Promise<PluginRestoreLoss[]> {
  const ex = executorOf(database);
  const [row] = await ex.all<{ plugin: string }>(
    "SELECT plugin FROM cms_plugin_migrations WHERE id = ?",
    [migrationId],
  );
  if (row === undefined) throw new Error(`No change ${migrationId} of a plugin's tables`);
  const change = (await pluginTablesHistory(database, row.plugin)).find(
    (c) => c.id === migrationId,
  );
  const plugin = await getPlugin(database, row.plugin);
  if (change === undefined || plugin === null) throw new Error(`No change ${migrationId}`);
  const { snapshot } = change;
  if (snapshot === null) throw new Error("This change kept no copy of the plugin's tables");
  if (snapshot.dialect !== database.dialect) throw new Error("The copy is of another database");
  const current = describePluginTables(plugin.segment, plugin.tables);
  const copied = new Map(
    describePluginTables(plugin.segment, change.previousTables).map((t) => [t.name, t]),
  );
  const losses: PluginRestoreLoss[] = [];
  await inTransaction(
    database,
    snapshot.dialect === "sqlite" ? snapshot.file : null,
    async (exec) => {
      for (const table of current) {
        const before = copied.get(table.name);
        const columns = new Set(table.columns.map((c) => c.name));
        const key = before?.primaryKey?.columns ?? [];
        const source =
          snapshot.dialect === "sqlite"
            ? `${ATTACHED}.${quote(table.name)}`
            : `${quote(snapshot.schema)}.${quote(
                snapshot.tables.find((t) => t.table === table.name)?.copy ?? "",
              )}`;
        const comparable =
          before !== undefined && key.length > 0 && key.every((c) => columns.has(c));
        const sql = comparable
          ? `SELECT count(*) AS n FROM ${quote(table.name)} t WHERE NOT EXISTS (SELECT 1 FROM ${source} c WHERE ${key
              .map((c) => `c.${quote(c)} = t.${quote(c)}`)
              .join(" AND ")})`
          : `SELECT count(*) AS n FROM ${quote(table.name)}`;
        const [counted] = await exec.all<{ n: number | string | bigint }>(sql);
        const rows = Number(counted?.n ?? 0);
        if (rows > 0) losses.push({ table: table.name, rows });
      }
    },
  );
  return losses;
}

/**
 * The rows a copy holds, per table (ADR 0044): what restoring it brings back,
 * for the dialog that offers it when a plugin whose data was deleted is
 * installed again.
 */
export async function countPluginSnapshotRows(
  database: Database,
  migrationId: string,
): Promise<{ table: string; rows: number }[]> {
  const ex = executorOf(database);
  const [row] = await ex.all<{ plugin: string }>(
    "SELECT plugin FROM cms_plugin_migrations WHERE id = ?",
    [migrationId],
  );
  if (row === undefined) throw new Error(`No change ${migrationId} of a plugin's tables`);
  const change = (await pluginTablesHistory(database, row.plugin)).find(
    (c) => c.id === migrationId,
  );
  const plugin = await getPlugin(database, row.plugin);
  if (change === undefined || plugin === null) throw new Error(`No change ${migrationId}`);
  const { snapshot } = change;
  if (snapshot === null) throw new Error("This change kept no copy of the plugin's tables");
  if (snapshot.dialect !== database.dialect) throw new Error("The copy is of another database");
  const counts: { table: string; rows: number }[] = [];
  await inTransaction(
    database,
    snapshot.dialect === "sqlite" ? snapshot.file : null,
    async (exec) => {
      for (const table of describePluginTables(plugin.segment, change.previousTables)) {
        const source =
          snapshot.dialect === "sqlite"
            ? `${ATTACHED}.${quote(table.name)}`
            : `${quote(snapshot.schema)}.${quote(
                snapshot.tables.find((t) => t.table === table.name)?.copy ?? "",
              )}`;
        const [counted] = await exec.all<{ n: number | string | bigint }>(
          `SELECT count(*) AS n FROM ${source}`,
        );
        counts.push({ table: table.name, rows: Number(counted?.n ?? 0) });
      }
    },
  );
  return counts.sort((a, b) => a.table.localeCompare(b.table));
}

/** What removing a plugin's data would drop: its tables and their rows. */
export async function previewPluginTablesRemoval(
  database: Database,
  name: string,
): Promise<{ table: string; rows: number }[]> {
  const plugin = await getPlugin(database, name);
  if (plugin === null) throw new Error(`The plugin "${name}" is not installed`);
  const tables = Object.keys(plugin.tables).map((table) => pluginTableName(plugin.segment, table));
  const present = await existingTables(database, tables);
  return Promise.all(
    present.sort().map(async (table) => ({ table, rows: await countRows(database, table) })),
  );
}

/**
 * Drops a plugin's tables, for an uninstall that deletes its data (ADR 0035).
 * Needs `confirm`, after the dry run of `previewPluginTablesRemoval`. A copy
 * is kept, as for any destructive change.
 */
export async function dropPluginTables(
  database: Database,
  name: string,
  options: PluginTablesOptions = {},
): Promise<{ status: "dropped" | "needsConfirmation"; snapshot: SnapshotReference | null }> {
  const plugin = await getPlugin(database, name);
  if (plugin === null) throw new Error(`The plugin "${name}" is not installed`);
  const tables = parentsFirst(describePluginTables(plugin.segment, plugin.tables));
  if (tables.length === 0) return { status: "dropped", snapshot: null };
  if (options.confirm !== true) return { status: "needsConfirmation", snapshot: null };
  const id = uuidv7();
  const file =
    database.dialect === "sqlite"
      ? sqliteSnapshotFile(database, plugin.segment, id, options.snapshotDirectory)
      : null;
  let snapshot: SnapshotReference | null = null;
  try {
    await inTransaction(database, file, async (exec) => {
      await checkStored(exec, name, pluginTablesHash(plugin.tables));
      snapshot = await copyTables(exec, tables, id, file);
      for (const table of [...tables].reverse()) await exec.run(`DROP TABLE ${quote(table.name)}`);
      await setTables(exec, name, plugin.version, {});
      await record(exec, {
        id,
        plugin: name,
        kind: "drop",
        fromVersion: plugin.version,
        toVersion: plugin.version,
        plan: { drops: tables.map((t) => t.name) },
        previousTables: plugin.tables,
        snapshot,
        appliedBy: options.appliedBy ?? null,
      });
    });
  } catch (error) {
    discardSnapshot(file === null ? null : { dialect: "sqlite", file });
    throw error;
  }
  await prunePluginSnapshots(database, name);
  return { status: "dropped", snapshot };
}
