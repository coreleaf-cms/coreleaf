import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sessionOf } from "@coreleaf/db";
import {
  openTestDatabase,
  selectTestRows,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCapabilityRegistry, SYSTEM_ACTOR, userActor } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { createMediaService } from "./media.ts";
import {
  createPackageStore,
  type PackageStore,
  uploadedChoices,
  versionsToDelete,
} from "./package-store.ts";
import { discoverPlugins } from "./plugin-discovery.ts";
import { temporaryFolders, writePlugin } from "./plugin-fixtures.test-data.ts";
import { pluginSettingDefinitions } from "./plugin-settings.ts";
import { createPlugins, PluginLoadError, type Plugins } from "./plugins.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService } from "./settings.ts";
import { readSiteNotices } from "./site-notices.ts";
import { createLocalStorage } from "./storage.ts";

const admin = { actor: userActor("00000000-0000-7000-8000-000000000001", "admin") };
const NAME = "@acme/forms";

type Seen = string[];
const seen = (): Seen => {
  const store = globalThis as { __cmsUpdateTest?: Seen };
  store.__cmsUpdateTest ??= [];
  return store.__cmsUpdateTest;
};

/** Records what ran; `fail` makes `activate` throw, after its tables changed. */
const module = (version: string, fail = false) => `
const seen = (globalThis.__cmsUpdateTest ??= []);
export default {
  async activate(context) {
    seen.push("activate ${version}");
    await context.tables.insert("submissions", { id: crypto.randomUUID(), form: "${version}" });
    ${fail ? 'throw new Error("activate broke");' : ""}
  },
  deactivate() { seen.push("deactivate ${version}"); },
};
`;

const submissions = (extra: Record<string, unknown> = {}) => ({
  columns: { id: { type: "uuid", notNull: true }, form: { type: "text", notNull: true }, ...extra },
  primaryKey: ["id"],
});

describe.each(testDialects())("updating an uploaded plugin on %s (ADR 0044)", (dialect) => {
  const folders = temporaryFolders();
  let test: TestDatabase;
  let site: string;
  let store: PackageStore;
  let changed: number;
  let entries: EntriesService;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    site = folders.create();
    store = createPackageStore({
      dataDir: join(site, "data"),
      versions: { coreVersion: "0.3.0", preactVersion: "11.2.0" },
    });
    mkdirSync(join(site, "snapshots"));
    seen().length = 0;
    changed = 0;
  });
  afterEach(async () => {
    await test.dispose();
    folders.dispose();
  });

  /** A version as an upload keeps it: its folder and its record. */
  function keep(version: string, manifest: Record<string, unknown>, code: string) {
    const root = join(store.folderOf("plugin"), NAME, version);
    writePlugin(root, NAME, { pkg: { version }, manifest: { ...manifest, version }, module: code });
    writeFileSync(
      join(store.folderOf("plugin"), NAME, `${version}.json`),
      JSON.stringify({ hash: version, uploadedAt: new Date().toISOString() }),
    );
  }

  async function boot(installed = "1.0.0"): Promise<Plugins> {
    const discovered = discoverPlugins({
      bundled: [],
      packages: [],
      siteDir: site,
      coreVersion: "0.3.0",
      uploaded: uploadedChoices(store, "plugin", () => installed),
    });
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [
        {
          slug: "posts",
          labels: { singular: "Post", plural: "Posts" },
          fields: [{ name: "title", label: "Title", type: "text" }],
        },
      ],
    });
    entries = createEntriesService({ database: test.database, registry });
    return createPlugins({
      database: test.database,
      discovered,
      settings: createSettingsService({
        database: test.database,
        settings: createSettingsRegistry({ definitions: pluginSettingDefinitions(discovered) }),
        env: {},
      }),
      capabilities: createCapabilityRegistry(),
      entries,
      media: createMediaService({
        database: test.database,
        storage: createLocalStorage({ root: join(site, "uploads") }),
        tempDir: join(site, "tmp"),
        registry,
        images: null,
      }),
      respond: {
        entry: async (entry) => ({ ...entry, author: null, route: null }),
        media: async (item) => ({ ...item, url: "", variants: [], createdBy: null }),
      },
      snapshotDirectory: join(site, "snapshots"),
      changed: () => {
        changed += 1;
      },
      uploads: { store, allowed: true, coreVersion: "0.3.0" },
      log: () => {},
    });
  }

  const tablesOnly = { permissions: { tables: true }, tables: { submissions: submissions() } };

  async function running(): Promise<Plugins> {
    keep("1.0.0", tablesOnly, module("1.0.0"));
    const plugins = await boot();
    await plugins.install(NAME, admin);
    await plugins.approve(NAME, admin);
    await plugins.activate(NAME, admin);
    return plugins;
  }

  const rows = async () =>
    (await selectTestRows(test.database, `SELECT form FROM cms_p_acme_forms_submissions`)).length;
  const version = async (plugins: Plugins) =>
    (await plugins.list(admin)).find((plugin) => plugin.name === NAME);

  it("lists the newer uploaded versions, and says first what an update approves and changes", async () => {
    const plugins = await running();
    keep(
      "1.1.0",
      {
        permissions: { tables: true, jobs: true },
        tables: { submissions: submissions({ note: { type: "text" } }) },
      },
      module("1.1.0"),
    );
    expect((await version(plugins))?.updates).toEqual(["1.1.0"]);
    const dry = await plugins.update(NAME, "1.1.0", admin);
    expect(dry).toMatchObject({
      status: "needsConfirmation",
      version: "1.1.0",
      permissions: ["jobs"],
    });
    expect(
      dry.status === "needsConfirmation" && dry.preview.plan.steps.map((step) => step.op),
    ).toEqual(["addColumn"]);
    // Nothing changed yet.
    expect(seen()).toEqual(["activate 1.0.0"]);
    expect(await version(plugins)).toMatchObject({ version: "1.0.0", installedVersion: "1.0.0" });
  });

  it("stops the old version, changes the tables, starts the new one and empties the cache", async () => {
    const plugins = await running();
    keep(
      "1.1.0",
      { ...tablesOnly, tables: { submissions: submissions({ note: { type: "text" } }) } },
      module("1.1.0"),
    );
    const before = changed;
    await expect(plugins.update(NAME, "1.1.0", { ...admin, confirm: true })).resolves.toEqual({
      status: "updated",
      version: "1.1.0",
    });
    expect(seen()).toEqual(["activate 1.0.0", "deactivate 1.0.0", "activate 1.1.0"]);
    expect(await version(plugins)).toMatchObject({
      version: "1.1.0",
      installedVersion: "1.1.0",
      status: "active",
      running: true,
      updates: [],
    });
    expect(await rows()).toBe(2);
    expect(changed).toBeGreaterThan(before);
    expect(await readSiteNotices(sessionOf(test.database))).toContainEqual(
      expect.objectContaining({ code: "restart_recommended", subject: `plugin:${NAME}` }),
    );
  });

  it("changes nothing when the new module does not load", async () => {
    const plugins = await running();
    keep("1.1.0", tablesOnly, 'throw new Error("no module");\n');
    await expect(plugins.update(NAME, "1.1.0", { ...admin, confirm: true })).rejects.toThrow(
      /1\.0\.0 keeps running/,
    );
    expect(seen()).toEqual(["activate 1.0.0"]);
    expect(await version(plugins)).toMatchObject({
      version: "1.0.0",
      installedVersion: "1.0.0",
      running: true,
    });
  });

  it("restores the copy and runs the old version again when the new one fails after its tables changed", async () => {
    const plugins = await running();
    keep(
      "1.1.0",
      { ...tablesOnly, tables: { submissions: submissions({ note: { type: "text" } }) } },
      module("1.1.0", true),
    );
    const update = plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
    await expect(update).rejects.toBeInstanceOf(PluginLoadError);
    await expect(update).rejects.toThrow(/1\.0\.0 runs again/);
    expect(seen()).toEqual([
      "activate 1.0.0",
      "deactivate 1.0.0",
      "activate 1.1.0",
      "activate 1.0.0",
    ]);
    expect(await version(plugins)).toMatchObject({
      version: "1.0.0",
      installedVersion: "1.0.0",
      running: true,
    });
    // The copy's rows, and the one the old version wrote when it started again; no column `note`.
    expect(await rows()).toBe(2);
    await expect(
      selectTestRows(test.database, "SELECT note FROM cms_p_acme_forms_submissions"),
    ).rejects.toThrow();
    expect(await readSiteNotices(sessionOf(test.database))).toContainEqual(
      expect.objectContaining({ code: "plugin_update_failed", subject: `plugin:${NAME}` }),
    );
  });

  it("moves an inactive plugin to the new version without running it", async () => {
    const plugins = await running();
    await plugins.deactivate(NAME, admin);
    keep("1.1.0", tablesOnly, module("1.1.0"));
    await plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
    expect(seen()).toEqual(["activate 1.0.0", "deactivate 1.0.0"]);
    expect(await version(plugins)).toMatchObject({ version: "1.1.0", status: "inactive" });
    await plugins.activate(NAME, admin);
    expect(seen()).toContain("activate 1.1.0");
  });

  it("refuses a second update of the same plugin while one runs", async () => {
    const plugins = await running();
    keep("1.1.0", tablesOnly, module("1.1.0"));
    let release = (): void => {};
    const held = store.locked(NAME, () => new Promise<void>((done) => (release = done)));
    await expect(plugins.update(NAME, "1.1.0", { ...admin, confirm: true })).rejects.toMatchObject({
      details: { reason: "package_busy" },
    });
    release();
    await held;
  });

  const withNote = {
    ...tablesOnly,
    tables: { submissions: submissions({ note: { type: "text" } }) },
  };

  it("rolls back an update that changed no tables by only using the previous folder, keeping every row", async () => {
    const plugins = await running();
    keep("1.1.0", tablesOnly, module("1.1.0"));
    await plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
    expect(await rows()).toBe(2);
    expect((await version(plugins))?.rollback).toBe("1.0.0");
    const dry = await plugins.rollback(NAME, admin);
    expect(dry).toMatchObject({
      status: "needsConfirmation",
      version: "1.0.0",
      tables: "plan",
      lost: [],
    });
    expect(dry.status === "needsConfirmation" && dry.preview?.plan.steps).toEqual([]);
    await expect(plugins.rollback(NAME, { ...admin, confirm: true })).resolves.toEqual({
      status: "rolledBack",
      version: "1.0.0",
    });
    expect(seen().slice(-2)).toEqual(["deactivate 1.1.0", "activate 1.0.0"]);
    // Nothing was restored: the rows written by 1.1.0 stay.
    expect(await rows()).toBe(3);
    expect(await version(plugins)).toMatchObject({
      version: "1.0.0",
      installedVersion: "1.0.0",
      running: true,
      rollback: null,
      updates: ["1.1.0"],
    });
  });

  it("counts the rows a rollback loses when the update changed the tables, restores its copy and keeps the content", async () => {
    const plugins = await running();
    keep("1.1.0", withNote, module("1.1.0"));
    await plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
    // Content created after the update.
    const post = await entries.create(
      "posts",
      { values: { title: "After the update" } },
      {
        actor: SYSTEM_ACTOR,
      },
    );
    const dry = await plugins.rollback(NAME, admin);
    expect(dry).toMatchObject({
      status: "needsConfirmation",
      version: "1.0.0",
      tables: "restore",
      lost: [{ table: "cms_p_acme_forms_submissions", rows: 1 }],
    });
    expect(seen()).toEqual(["activate 1.0.0", "deactivate 1.0.0", "activate 1.1.0"]);
    await plugins.rollback(NAME, { ...admin, confirm: true });
    expect(seen().slice(-2)).toEqual(["deactivate 1.1.0", "activate 1.0.0"]);
    // The copy's row, and the one 1.0.0 wrote when it started again.
    expect(await rows()).toBe(2);
    await expect(
      selectTestRows(test.database, "SELECT note FROM cms_p_acme_forms_submissions"),
    ).rejects.toThrow();
    expect(await entries.get("posts", post.id, { actor: SYSTEM_ACTOR })).toMatchObject({
      values: { title: "After the update" },
    });
    expect(await version(plugins)).toMatchObject({ version: "1.0.0", installedVersion: "1.0.0" });
  });

  it("remembers the update across a restart, and narrows the approvals back", async () => {
    const plugins = await running();
    keep("1.1.0", { ...tablesOnly, permissions: { tables: true, jobs: true } }, module("1.1.0"));
    await plugins.update(NAME, "1.1.0", { ...admin, confirm: true });
    await plugins.stop();
    const restarted = await boot("1.1.0");
    await restarted.boot();
    expect((await version(restarted))?.rollback).toBe("1.0.0");
    await restarted.rollback(NAME, { ...admin, confirm: true });
    const dry = await restarted.update(NAME, "1.1.0", admin);
    expect(dry).toMatchObject({ status: "needsConfirmation", permissions: ["jobs"] });
  });

  it("keeps the version in use and the two previous ones, never one in memory or a rollback's origin", () => {
    const stored = ["1.4.0", "1.3.0", "1.2.0", "1.1.0", "1.0.0", "2.0.0"];
    expect(versionsToDelete(stored, "1.4.0", new Set())).toEqual(["1.1.0", "1.0.0"]);
    expect(versionsToDelete(stored, "1.4.0", new Set(["1.0.0"]))).toEqual(["1.1.0"]);
  });

  it("deletes older versions once updated past them, and on request, ending the rollback", async () => {
    keep("1.0.0", tablesOnly, module("1.0.0"));
    const plugins = await boot();
    await plugins.install(NAME, admin);
    for (const next of ["1.1.0", "1.2.0", "1.3.0"]) {
      keep(next, tablesOnly, module(next));
      await plugins.update(NAME, next, { ...admin, confirm: true });
    }
    // Never activated: no module in memory. 1.0.0 goes; 1.1.0 and 1.2.0 stay.
    expect(store.versions("plugin", NAME).map((item) => item.version)).toEqual([
      "1.3.0",
      "1.2.0",
      "1.1.0",
    ]);
    expect(await plugins.deletePreviousVersions(NAME, admin)).toEqual({
      status: "needsConfirmation",
      versions: ["1.2.0", "1.1.0"],
      endsRollback: true,
    });
    await plugins.deletePreviousVersions(NAME, { ...admin, confirm: true });
    expect(store.versions("plugin", NAME).map((item) => item.version)).toEqual(["1.3.0"]);
    expect(await version(plugins)).toMatchObject({ rollback: null, previousVersions: [] });
    await expect(plugins.rollback(NAME, { ...admin, confirm: true })).rejects.toThrow(
      /no update to roll back/,
    );
  });
});
