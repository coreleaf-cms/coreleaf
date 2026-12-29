import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sessionOf, transaction } from "../session.ts";
import {
  executeTestStatement,
  openTestDatabase,
  selectTestRows,
  type TestDatabase,
  testDialects,
} from "../testing.ts";
import { insertUser } from "../users.ts";
import { uuidv7 } from "../uuid.ts";
import { type PluginTables, parsePluginTables } from "./describe.ts";
import { pluginTableRepository } from "./repository.ts";
import {
  applyPluginTables,
  approvePluginPermissions,
  claimPluginNamespace,
  countPluginSnapshotRows,
  deletePluginSnapshot,
  dropPluginTables,
  getPlugin,
  installPlugin,
  listPluginSnapshots,
  listPlugins,
  pluginTablesHistory,
  previewPluginTables,
  previewPluginTablesRemoval,
  restorePluginTables,
  setPluginStatus,
} from "./store.ts";

const submissions = {
  columns: {
    id: { type: "uuid", notNull: true },
    form: { type: "text", notNull: true },
    entry: { type: "uuid" },
    total: { type: "decimal", decimals: 2 },
    paid: { type: "boolean" },
    data: { type: "json" },
    at: { type: "timestamp" },
    day: { type: "date" },
    score: { type: "float" },
    count: { type: "integer" },
  },
  primaryKey: ["id"],
  indexes: [{ columns: ["form", "at"] }],
};
const answers = {
  columns: { submission: { type: "uuid", notNull: true }, value: { type: "text" } },
  primaryKey: ["submission"],
  foreignKeys: [
    {
      columns: ["submission"],
      references: { table: "submissions", columns: ["id"] },
      onDelete: "cascade",
    },
  ],
};
const v1: PluginTables = parsePluginTables({ submissions, answers } as never);

describe.each(testDialects())("plugin tables on %s", (dialect) => {
  let test: TestDatabase;
  let folder: string;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    folder = mkdtempSync(join(tmpdir(), "cms-plugin-tables-"));
  });
  afterEach(async () => {
    await test.dispose();
    rmSync(folder, { recursive: true, force: true });
  });

  const options = () => ({ snapshotDirectory: folder });
  async function installed(name: string) {
    const plugin = await getPlugin(test.database, name);
    if (plugin === null) throw new Error(`${name} is not installed`);
    return plugin;
  }
  async function migrate(name: string, version: string, tables: PluginTables, confirm = false) {
    const preview = await previewPluginTables(test.database, name, { version, tables });
    return applyPluginTables(test.database, preview, { ...options(), confirm });
  }
  const tableNames = async () => {
    const rows =
      dialect === "sqlite"
        ? await selectTestRows(
            test.database,
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'cms\\_p\\_%' ESCAPE '\\' ORDER BY name",
          )
        : await selectTestRows(
            test.database,
            "SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'cms\\_p\\_%' ESCAPE '\\' ORDER BY tablename",
          );
    return rows.map((row) => row["name"]);
  };

  it("installs a plugin with its segment, and keeps it after an uninstall", async () => {
    const forms = await installPlugin(test.database, { name: "@acme/forms", version: "1.0.0" });
    expect(forms).toMatchObject({ segment: "acme_forms", status: "inactive", tables: {} });
    const other = await installPlugin(test.database, { name: "acme-forms", version: "1.0.0" });
    expect(other.segment).toMatch(/^acmeforms[0-9a-f]{6}$/);
    expect((await listPlugins(test.database)).map((p) => p.name)).toEqual([
      "@acme/forms",
      "acme-forms",
    ]);
    expect(await getPlugin(test.database, "@acme/missing")).toBeNull();
    await approvePluginPermissions(test.database, "@acme/forms", { jobs: true });
    await setPluginStatus(test.database, "@acme/forms", "active");
    expect(await getPlugin(test.database, "@acme/forms")).toMatchObject({
      status: "active",
      approvedPermissions: { jobs: true },
    });
    await setPluginStatus(test.database, "@acme/forms", "uninstalled");
    const again = await installPlugin(test.database, { name: "@acme/forms", version: "1.1.0" });
    expect(again).toMatchObject({ segment: "acme_forms", status: "inactive" });
    await expect(setPluginStatus(test.database, "@acme/missing", "active")).rejects.toThrow(
      /not installed/,
    );
  });

  it("gives a plugin its blocks' namespace once, refusing one another package holds", async () => {
    await installPlugin(test.database, { name: "@acme/sections", version: "1.0.0" });
    await installPlugin(test.database, { name: "@other/sections", version: "1.0.0" });
    expect((await installed("@acme/sections")).namespace).toBeNull();
    expect(await claimPluginNamespace(test.database, "@acme/sections", "acme-sections")).toEqual({
      status: "claimed",
    });
    expect(await claimPluginNamespace(test.database, "@acme/sections", "acme-sections")).toEqual({
      status: "claimed",
    });
    expect(await claimPluginNamespace(test.database, "@other/sections", "acme-sections")).toEqual({
      status: "taken",
      by: "@acme/sections",
    });
    expect(await claimPluginNamespace(test.database, "@acme/sections", "acme-blocks")).toEqual({
      status: "fixed",
      namespace: "acme-sections",
    });
    // Kept through an uninstall: the same package finds it again.
    await setPluginStatus(test.database, "@acme/sections", "uninstalled");
    await installPlugin(test.database, { name: "@acme/sections", version: "2.0.0" });
    expect((await installed("@acme/sections")).namespace).toBe("acme-sections");
  });

  it("creates the declared tables, and changes them with a dry run, a copy and a history", async () => {
    const user = { id: uuidv7() };
    const at = new Date().toISOString();
    await insertUser(sessionOf(test.database), {
      id: user.id,
      email: "admin@example.com",
      name: "Admin",
      emailVerified: true,
      image: null,
      role: "admin",
      mustChangePassword: false,
      createdAt: at,
      updatedAt: at,
    });
    await installPlugin(test.database, { name: "@acme/forms", version: "1.0.0" });
    expect(await migrate("@acme/forms", "1.0.0", v1)).toMatchObject({
      status: "applied",
      snapshot: null,
    });
    expect(await tableNames()).toEqual([
      "cms_p_acme_forms_answers",
      "cms_p_acme_forms_submissions",
    ]);

    const plugin = await installed("@acme/forms");
    const repo = pluginTableRepository(test.database, plugin);
    const id = uuidv7();
    await repo.insert("submissions", { id, form: "contact", total: "12.5", paid: true });
    await repo.insert("answers", { submission: id, value: "hi" });

    const { count: _, ...kept } = submissions.columns;
    const v2 = parsePluginTables({
      submissions: { ...submissions, columns: { ...kept, phone: { type: "text" } } },
    } as never);
    const preview = await previewPluginTables(test.database, "@acme/forms", {
      version: "2.0.0",
      tables: v2,
    });
    expect(preview.steps.map((s) => [s.step.op, s.destructive, s.rows])).toEqual([
      ["dropTable", true, 1],
      ["dropColumn", true, 0],
      ["addColumn", false, 0],
    ]);
    expect(await applyPluginTables(test.database, preview, options())).toMatchObject({
      status: "needsConfirmation",
    });
    const applied = await applyPluginTables(test.database, preview, {
      ...options(),
      confirm: true,
      appliedBy: user.id,
    });
    expect(applied.status).toBe("applied");
    expect(await tableNames()).toEqual(["cms_p_acme_forms_submissions"]);
    expect((await getPlugin(test.database, "@acme/forms"))?.version).toBe("2.0.0");
    const [change] = await pluginTablesHistory(test.database, "@acme/forms");
    expect(change).toMatchObject({
      kind: "migrate",
      fromVersion: "1.0.0",
      toVersion: "2.0.0",
      appliedBy: user.id,
    });
    expect(change?.snapshot).not.toBeNull();

    // A plan made before is stale now.
    await expect(
      applyPluginTables(test.database, preview, { ...options(), confirm: true }),
    ).rejects.toThrow(/changed since the plan was made/);

    // Restoring brings the tables and rows of 1.0.0 back, and only those.
    await restorePluginTables(
      test.database,
      applied.status === "applied" ? (applied.migrationId as string) : "",
    );
    expect(await tableNames()).toEqual([
      "cms_p_acme_forms_answers",
      "cms_p_acme_forms_submissions",
    ]);
    const restored = await installed("@acme/forms");
    expect(restored.version).toBe("1.0.0");
    const back = pluginTableRepository(test.database, restored);
    expect(await back.select("submissions", { id })).toEqual([
      {
        id,
        form: "contact",
        entry: null,
        total: "12.50",
        paid: true,
        data: null,
        at: null,
        day: null,
        score: null,
        count: null,
      },
    ]);
    expect(await back.select("answers", { submission: id })).toEqual([
      { submission: id, value: "hi" },
    ]);
    expect((await pluginTablesHistory(test.database, "@acme/forms"))[0]?.kind).toBe("restore");
  });

  it("fills the default of a notNull column added to a table with rows", async () => {
    await installPlugin(test.database, { name: "@acme/forms", version: "1.0.0" });
    await migrate("@acme/forms", "1.0.0", v1);
    const id = uuidv7();
    await pluginTableRepository(test.database, await installed("@acme/forms")).insert(
      "submissions",
      { id, form: "contact" },
    );
    const v2 = parsePluginTables({
      submissions: {
        ...submissions,
        columns: {
          ...submissions.columns,
          state: { type: "text", notNull: true, default: "it's new" },
          tries: { type: "integer", notNull: true, default: 0 },
          fee: { type: "decimal", decimals: 2, notNull: true, default: "1.5" },
          open: { type: "boolean", notNull: true, default: true },
        },
      },
      answers,
    } as never);
    expect((await migrate("@acme/forms", "1.1.0", v2)).status).toBe("applied");
    const repo = pluginTableRepository(test.database, await installed("@acme/forms"));
    expect((await repo.select("submissions", { id }))[0]).toMatchObject({
      state: "it's new",
      tries: 0,
      fee: "1.50",
      open: true,
    });
    const other = uuidv7();
    await repo.insert("submissions", { id: other, form: "b" });
    expect((await repo.select("submissions", { id: other }))[0]).toMatchObject({ tries: 0 });
  });

  it("refuses a plan it cannot apply, and a table that already exists", async () => {
    await installPlugin(test.database, { name: "@acme/forms", version: "1.0.0" });
    await migrate("@acme/forms", "1.0.0", v1);
    const changed = parsePluginTables({
      submissions: {
        ...submissions,
        columns: { ...submissions.columns, form: { type: "integer" } },
      },
      answers,
    } as never);
    const result = await migrate("@acme/forms", "2.0.0", changed);
    expect(result.status).toBe("notApplicable");
    await installPlugin(test.database, { name: "acme", version: "1.0.0" });
    const plugin = await getPlugin(test.database, "acme");
    // "acme" followed by "_" starts "acme_forms": the segment gets a hash.
    expect(plugin?.segment).toMatch(/^acme[0-9a-f]{6}$/);
    const clash = parsePluginTables({ forms_submissions: submissions } as never);
    const preview = await previewPluginTables(test.database, "acme", {
      version: "1.0.0",
      tables: clash,
    });
    expect(preview.problems).toEqual([]);
    await executeTestStatement(test.database, 'CREATE TABLE "cms_p_acme_forms_extra" (id text)');
    const extra = parsePluginTables({ ...v1, extra: submissions } as never);
    const blocked = await previewPluginTables(test.database, "@acme/forms", {
      version: "1.1.0",
      tables: extra,
    });
    expect(blocked.problems).toEqual(['The table "cms_p_acme_forms_extra" already exists']);
    expect(blocked.applicable).toBe(false);
  });

  it("drops the tables of an uninstall that deletes the data, after a dry run and a confirmation", async () => {
    await installPlugin(test.database, { name: "@acme/forms", version: "1.0.0" });
    await migrate("@acme/forms", "1.0.0", v1);
    const repo = pluginTableRepository(test.database, await installed("@acme/forms"));
    await repo.insert("submissions", { id: uuidv7(), form: "contact" });
    expect(await previewPluginTablesRemoval(test.database, "@acme/forms")).toEqual([
      { table: "cms_p_acme_forms_answers", rows: 0 },
      { table: "cms_p_acme_forms_submissions", rows: 1 },
    ]);
    expect((await dropPluginTables(test.database, "@acme/forms", options())).status).toBe(
      "needsConfirmation",
    );
    const dropped = await dropPluginTables(test.database, "@acme/forms", {
      ...options(),
      confirm: true,
    });
    expect(dropped.status).toBe("dropped");
    if (dropped.snapshot?.dialect === "sqlite")
      expect(existsSync(dropped.snapshot.file)).toBe(true);
    expect(await tableNames()).toEqual([]);
    expect((await getPlugin(test.database, "@acme/forms"))?.tables).toEqual({});

    // Its copy counts what it brings back, and restoring it gives the rows back (ADR 0044).
    const [drop] = await pluginTablesHistory(test.database, "@acme/forms");
    expect(drop?.kind).toBe("drop");
    if (drop === undefined) throw new Error("no drop");
    expect(await countPluginSnapshotRows(test.database, drop.id)).toEqual([
      { table: "cms_p_acme_forms_answers", rows: 0 },
      { table: "cms_p_acme_forms_submissions", rows: 1 },
    ]);
    await restorePluginTables(test.database, drop.id);
    expect((await getPlugin(test.database, "@acme/forms"))?.tables).toEqual(v1);
    expect(
      await selectTestRows(test.database, "SELECT form FROM cms_p_acme_forms_submissions"),
    ).toEqual([{ form: "contact" }]);
  });

  it("keeps the newest two copies of a plugin, and deletes one by hand", async () => {
    await installPlugin(test.database, { name: "@acme/forms", version: "1.0.0" });
    await migrate("@acme/forms", "1.0.0", v1);
    const versions = ["1.1.0", "1.2.0", "1.3.0"];
    let tables: Record<string, unknown> = { ...v1 };
    for (const [i, version] of versions.entries()) {
      tables = {
        ...tables,
        [`extra${i}`]: { columns: { id: { type: "uuid" } }, primaryKey: ["id"] },
      };
      const next = parsePluginTables(tables as never);
      expect((await migrate("@acme/forms", version, next)).status).toBe("applied");
    }
    const copies = await listPluginSnapshots(test.database);
    expect(copies.map((c) => c.version)).toEqual(["1.2.0", "1.1.0"]);
    const history = await pluginTablesHistory(test.database, "@acme/forms");
    const pruned = history.find((c) => c.fromVersion === "1.0.0");
    expect(pruned?.snapshot).toBeNull();
    const [newest] = copies;
    if (newest === undefined) throw new Error("no copy");
    await deletePluginSnapshot(test.database, newest.migrationId);
    if (newest.snapshot.dialect === "sqlite") expect(existsSync(newest.snapshot.file)).toBe(false);
    expect((await listPluginSnapshots(test.database)).map((c) => c.version)).toEqual(["1.1.0"]);
  });

  describe("the repository", () => {
    let repo: ReturnType<typeof pluginTableRepository>;
    beforeEach(async () => {
      await installPlugin(test.database, { name: "@acme/forms", version: "1.0.0" });
      await migrate("@acme/forms", "1.0.0", v1);
      repo = pluginTableRepository(test.database, await installed("@acme/forms"));
    });

    it("round-trips every column type", async () => {
      const id = uuidv7();
      const row = {
        id,
        form: "order",
        entry: uuidv7(),
        total: "199.90",
        paid: false,
        data: { items: [1, "two", null], ok: true },
        at: "2026-12-13T10:20:30.000Z",
        day: "2026-12-13",
        score: 0.25,
        count: 42,
      };
      await repo.insert("submissions", row);
      expect(await repo.select("submissions", { id })).toEqual([row]);
      expect(await repo.select("submissions", { form: "order" })).toHaveLength(1);
      expect(
        await repo.select("submissions", { form: "order", at: "2026-12-13T10:20:30.000Z" }),
      ).toHaveLength(1);
    });

    it("updates and deletes by key, inside the core's transactions", async () => {
      const id = uuidv7();
      await transaction(test.database, async (session) => {
        await repo.insert("submissions", { id, form: "a" }, session);
        await repo.insert("answers", { submission: id, value: "x" }, session);
      });
      expect(await repo.update("submissions", { id }, { paid: true })).toBe(1);
      expect((await repo.select("submissions", { id }))[0]?.["paid"]).toBe(true);
      expect(await repo.delete("submissions", { id })).toBe(1);
      // The foreign key to its own table cascades.
      expect(await repo.select("answers", { submission: id })).toEqual([]);
      await expect(
        transaction(test.database, async (session) => {
          await repo.insert("submissions", { id: uuidv7(), form: "b" }, session);
          throw new Error("rolled back");
        }),
      ).rejects.toThrow("rolled back");
      expect(await repo.select("submissions", { form: "b" })).toEqual([]);
    });

    it("tolerates ids of the core that no longer exist: they are plain values", async () => {
      const id = uuidv7();
      const gone = uuidv7();
      await repo.insert("submissions", { id, form: "a", entry: gone });
      expect((await repo.select("submissions", { id }))[0]?.["entry"]).toBe(gone);
    });

    it("orders by the columns that follow the filter's in a key, and pages after the last row read", async () => {
      const log: PluginTables = parsePluginTables({
        entries: {
          columns: {
            id: { type: "uuid", notNull: true },
            form: { type: "text", notNull: true },
            at: { type: "timestamp", notNull: true },
          },
          primaryKey: ["id"],
          indexes: [{ columns: ["form", "id"] }, { columns: ["at"] }],
        },
      } as never);
      await installPlugin(test.database, { name: "@acme/log", version: "1.0.0" });
      await migrate("@acme/log", "1.0.0", log);
      const logs = pluginTableRepository(test.database, await installed("@acme/log"));
      const ids: string[] = [];
      const start = Date.now();
      for (let i = 0; i < 7; i += 1) {
        // One per millisecond: within one, a UUIDv7's order is random.
        const id = uuidv7(start + i);
        ids.push(id);
        await logs.insert("entries", {
          id,
          form: i < 5 ? "a" : "b",
          at: `2026-12-${String(10 + i).padStart(2, "0")}T00:00:00.000Z`,
        });
      }
      const page = (after?: string) =>
        logs.select(
          "entries",
          { form: "a" },
          {
            limit: 2,
            order: { columns: ["id"], direction: "desc" },
            ...(after !== undefined && { after: { id: after } }),
          },
        );
      const first = await page();
      expect(first.map((row) => row["id"])).toEqual([ids[4], ids[3]]);
      const second = await page(first.at(-1)?.["id"] as string);
      expect(second.map((row) => row["id"])).toEqual([ids[2], ids[1]]);
      expect((await page(ids[1])).map((row) => row["id"])).toEqual([ids[0]]);
      // An order that starts a key needs no filter.
      const all = await logs.select("entries", {}, { order: { columns: ["id"] }, limit: 3 });
      expect(all.map((row) => row["id"])).toEqual(ids.slice(0, 3));

      expect(await logs.count("entries", { form: "a" })).toBe(5);
      expect(await logs.count("entries", {})).toBe(7);

      // A retention: the rows older than a moment.
      expect(await logs.delete("entries", {}, { below: { at: "2026-12-12T00:00:00.000Z" } })).toBe(
        2,
      );
      expect(await logs.count("entries", {})).toBe(5);

      await expect(
        logs.select("entries", { form: "a" }, { order: { columns: ["at"] } }),
      ).rejects.toThrow(/Order or range/);
      await expect(
        logs.select(
          "entries",
          {},
          { order: { columns: ["at"] }, after: { at: "2026-12-12T00:00:00.000Z" } },
        ),
      ).rejects.toThrow(/holds its primary key/);
      await expect(
        logs.delete("entries", { form: "a" }, { below: { at: "2026-12-12T00:00:00.000Z" } }),
      ).rejects.toThrow(/Order or range/);
      await expect(
        logs.count("entries", { at: "2026-12-12T00:00:00.000Z", form: "a" }),
      ).rejects.toThrow(/leading columns/);
    });

    it.each([
      [
        "another plugin's table",
        () => repo.select("cms_p_other_orders", { id: uuidv7() }),
        /No table "cms_p_other_orders" in the plugin "@acme\/forms"/,
      ],
      ["a core table", () => repo.select("cms_users", { id: uuidv7() }), /No table "cms_users"/],
      [
        "a full table name of its own",
        () => repo.select("cms_p_acme_forms_submissions", { id: uuidv7() }),
        /No table/,
      ],
      [
        "an inherited name",
        () => repo.select("constructor", { id: uuidv7() }),
        /No table "constructor"/,
      ],
      [
        "a filter that is not a key or an index",
        () => repo.select("submissions", { paid: true }),
        /leading columns/,
      ],
      [
        "a filter on the second column of an index",
        () => repo.select("submissions", { at: "2026-12-13T10:20:30.000Z" }),
        /leading columns/,
      ],
      ["an empty filter", () => repo.delete("submissions", {}), /leading columns/],
      [
        "an unknown column",
        () => repo.insert("submissions", { id: uuidv7(), form: "a", nope: 1 }),
        /No column "nope"/,
      ],
      [
        "a missing notNull column",
        () => repo.insert("submissions", { id: uuidv7() }),
        /"form" is required/,
      ],
      [
        "null in a notNull column",
        () => repo.update("submissions", { id: uuidv7() }, { form: null }),
        /cannot be null/,
      ],
      [
        "a wrong type",
        () => repo.insert("submissions", { id: uuidv7(), form: 3 }),
        /Invalid value for "form"/,
      ],
      [
        "a uuid that is not one",
        () => repo.insert("submissions", { id: "1", form: "a" }),
        /Invalid value for "id"/,
      ],
      [
        "too many decimals",
        () => repo.insert("submissions", { id: uuidv7(), form: "a", total: "1.234" }),
        /at most 2 decimal places/,
      ],
      [
        "a limit too high",
        () => repo.select("submissions", { form: "a" }, { limit: 5000 }),
        /limit/,
      ],
    ])("refuses %s", async (_label, call, message) => {
      await expect(call()).rejects.toThrow(message);
    });
  });
});
