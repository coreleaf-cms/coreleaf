import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { sessionOf } from "@coreleaf/db";
import {
  executeTestStatement,
  openTestDatabase,
  selectTestRows,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import type { PluginContext } from "@coreleaf/plugin-kit";
import {
  type CollectionInput,
  type ContentDocument,
  type ContentRegistry,
  createBaseContentRegistry,
} from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCapabilityRegistry, ForbiddenError, SYSTEM_ACTOR, userActor } from "./access.ts";
import { type ChangeEvents, createChangeEvents } from "./changes.ts";
import { type EncryptionKey, generateEncryptionKey, parseEncryptionKey } from "./encryption.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ValidationError } from "./errors.ts";
import { createMediaService, type MediaService } from "./media.ts";
import { discoverPlugins } from "./plugin-discovery.ts";
import { type PluginFiles, temporaryFolders, writePlugin } from "./plugin-fixtures.test-data.ts";
import { pluginSettingDefinitions } from "./plugin-settings.ts";
import { createPlugins, PluginLoadError, type Plugins } from "./plugins.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService, type SettingsService } from "./settings.ts";
import { readSiteNotices } from "./site-notices.ts";
import { createLocalStorage } from "./storage.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [{ name: "title", label: "Title", type: "text" }],
};

/** What the test plugins' modules write, so a test can see what ran. */
type Seen = Record<string, string[]>;
const seen = (): Seen => {
  const store = globalThis as { __cmsPluginsTest?: Seen };
  store.__cmsPluginsTest ??= {};
  return store.__cmsPluginsTest;
};

/** A module that records its activation and inserts a row through its context. */
const recordingModule = (tag: string) => `
const seen = (globalThis.__cmsPluginsTest ??= {});
export default {
  async activate(context) {
    (seen["${tag}"] ??= []).push("activate " + context.plugin.version);
    if (context.plugin.name === "@acme/forms") {
      await context.tables.insert("submissions", { id: crypto.randomUUID(), form: "contact" });
    }
  },
  deactivate() { (seen["${tag}"] ??= []).push("deactivate"); },
};
`;

const formsManifest = {
  permissions: { tables: true, "content:read": { collections: ["posts"] } },
  tables: {
    submissions: {
      columns: { id: { type: "uuid", notNull: true }, form: { type: "text", notNull: true } },
      primaryKey: ["id"],
      indexes: [{ columns: ["form"] }],
    },
  },
};

const system = { actor: SYSTEM_ACTOR };
const admin = { actor: userActor("00000000-0000-7000-8000-000000000001", "admin") };
const editor = { actor: userActor("00000000-0000-7000-8000-000000000002", "editor") };

describe.each(testDialects())("plugins on %s", (dialect) => {
  const folders = temporaryFolders();
  let test: TestDatabase;
  let site: string;
  let entries: EntriesService;
  let media: MediaService;
  const logs: string[] = [];
  let settings: SettingsService;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    site = folders.create();
    const registry = await createSchemaRegistry({ database: test.database, collections: [posts] });
    entries = createEntriesService({ database: test.database, registry });
    media = createMediaService({
      database: test.database,
      storage: createLocalStorage({ root: join(site, "uploads") }),
      tempDir: join(site, "tmp"),
      registry,
      images: null,
    });
    mkdirSync(join(site, "snapshots"));
    logs.length = 0;
    for (const key of Object.keys(seen())) delete seen()[key];
  });
  afterEach(async () => {
    await test.dispose();
    folders.dispose();
  });

  function plugins(
    packages: Record<string, { name: string; files?: PluginFiles; bundled?: boolean }>,
    options: {
      safeMode?: boolean;
      timeoutMs?: number;
      content?: ContentRegistry;
      changes?: ChangeEvents;
      locked?: Record<string, unknown>;
      env?: Record<string, string>;
      encryption?: EncryptionKey;
    } = {},
  ): Plugins {
    const bundled: string[] = [];
    const listed: string[] = [];
    for (const [folder, { name, files, bundled: isBundled }] of Object.entries(packages)) {
      writePlugin(join(site, folder), name, files);
      (isBundled === true ? bundled : listed).push(
        isBundled === true ? join(site, folder) : `./${folder}`,
      );
    }
    const discovered = discoverPlugins({
      bundled,
      packages: listed,
      siteDir: site,
      coreVersion: "0.3.0",
    });
    settings = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry({
        definitions: pluginSettingDefinitions(discovered),
        locked: options.locked,
      }),
      env: options.env ?? {},
      changes: options.changes,
      ...(options.encryption !== undefined && { encryption: options.encryption }),
    });
    return createPlugins({
      database: test.database,
      discovered,
      settings,
      capabilities: createCapabilityRegistry(),
      entries,
      media,
      respond: {
        entry: async (entry) => ({ ...entry, author: null, route: null }),
        media: async (item) => ({ ...item, url: "", variants: [], createdBy: null }),
      },
      snapshotDirectory: join(site, "snapshots"),
      log: (_level, message) => logs.push(message),
      ...(options.safeMode !== undefined && { safeMode: options.safeMode }),
      ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
      ...(options.content !== undefined && { content: options.content }),
      ...(options.changes !== undefined && { changes: options.changes }),
    });
  }
  const forms = (
    version = "1.0.0",
    manifest: Record<string, unknown> = formsManifest,
    module?: string,
  ) => ({
    name: "@acme/forms",
    files: {
      pkg: { version },
      manifest: { ...manifest, version },
      module: module ?? recordingModule(`forms-${version}`),
    },
  });
  const rows = async () =>
    Number(
      (
        await selectTestRows(
          test.database,
          "SELECT count(*) AS n FROM cms_p_acme_forms_submissions",
        )
      )[0]?.["n"],
    );

  it("installs, approves, activates, deactivates and uninstalls, keeping the data", async () => {
    const manager = plugins({ forms: forms() });
    expect((await manager.list(admin)).map((p) => [p.name, p.status])).toEqual([
      ["@acme/forms", "available"],
    ]);
    expect(seen()).toEqual({});

    const installed = await manager.install("@acme/forms", admin);
    expect(installed).toMatchObject({ status: "inactive", running: false, segment: "acme_forms" });
    expect(installed.unapproved).toEqual(["content:read", "tables"]);
    expect(seen()).toEqual({});

    expect(await manager.activate("@acme/forms", admin)).toEqual({
      status: "needsApproval",
      permissions: ["content:read", "tables"],
    });
    expect((await manager.approve("@acme/forms", admin)).unapproved).toEqual([]);
    expect(await manager.activate("@acme/forms", admin)).toEqual({ status: "active" });
    expect(seen()["forms-1.0.0"]).toEqual(["activate 1.0.0"]);
    expect(await rows()).toBe(1);

    expect(await manager.deactivate("@acme/forms", admin)).toMatchObject({
      status: "inactive",
      running: false,
    });
    expect(seen()["forms-1.0.0"]).toEqual(["activate 1.0.0", "deactivate"]);
    expect(await rows()).toBe(1);

    expect(await manager.uninstall("@acme/forms", admin)).toEqual({ status: "uninstalled" });
    expect(await rows()).toBe(1);
    await manager.install("@acme/forms", admin);
    await manager.activate("@acme/forms", admin);
    expect(await rows()).toBe(2);
  });

  it("deletes the data on uninstall only after the dry run is confirmed", async () => {
    const manager = plugins({ forms: forms() });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await manager.activate("@acme/forms", admin);
    expect(await manager.uninstall("@acme/forms", { ...admin, deleteData: true })).toEqual({
      status: "needsConfirmation",
      tables: [{ table: "cms_p_acme_forms_submissions", rows: 1 }],
      settings: [],
      jobs: 0,
      redirects: 0,
      content: [],
    });
    expect((await manager.list(admin))[0]?.running).toBe(true);
    expect(
      await manager.uninstall("@acme/forms", { ...admin, deleteData: true, confirm: true }),
    ).toEqual({ status: "uninstalled" });
    await expect(rows()).rejects.toThrow();
    const [copy] = await manager.snapshots(admin);
    expect(copy).toMatchObject({ plugin: "@acme/forms", kind: "drop", version: "1.0.0" });
    await expect(manager.snapshots(editor)).rejects.toBeInstanceOf(ForbiddenError);
    await manager.deleteSnapshot(copy?.migrationId ?? "", admin);
    expect(await manager.snapshots(admin)).toEqual([]);
    await expect(manager.deleteSnapshot("nope", admin)).rejects.toThrow(/No copy/);
  });

  it("offers the copy of its deleted data when it is installed again, and restores it after a dry run", async () => {
    const manager = plugins({ forms: forms() });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await manager.activate("@acme/forms", admin);
    await manager.uninstall("@acme/forms", { ...admin, deleteData: true, confirm: true });
    // Not while it is uninstalled; offered once it is installed again.
    expect((await manager.list(admin))[0]?.restorable).toBeNull();
    const installed = await manager.install("@acme/forms", admin);
    expect(installed.restorable).toMatchObject({ version: "1.0.0", available: true });
    await expect(manager.restoreData("@acme/forms", editor)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await manager.restoreData("@acme/forms", admin)).toMatchObject({
      status: "needsConfirmation",
      version: "1.0.0",
      tables: [{ table: "cms_p_acme_forms_submissions", rows: 1 }],
    });
    await expect(rows()).rejects.toThrow();
    expect(await manager.restoreData("@acme/forms", { ...admin, confirm: true })).toEqual({
      status: "restored",
    });
    expect(await rows()).toBe(1);
    expect((await manager.list(admin))[0]?.restorable).toBeNull();
    await expect(manager.restoreData("@acme/forms", admin)).rejects.toThrow(/no copy/);
    // Its activation finds its data: 1.0.0's activate adds one row.
    await manager.activate("@acme/forms", admin);
    expect(await rows()).toBe(2);
  });

  // SQLite only: on Postgres the copies are a schema in the same database, and a restore
  // there is pg_dump's, which brings them back with it.
  it.skipIf(dialect === "postgres")(
    "shows a copy whose file is gone, as after restoring a backup, as not available (ADR 0060)",
    async () => {
      const manager = plugins({ forms: forms() });
      await manager.install("@acme/forms", admin);
      await manager.approve("@acme/forms", admin);
      await manager.activate("@acme/forms", admin);
      await manager.uninstall("@acme/forms", { ...admin, deleteData: true, confirm: true });
      rmSync(join(site, "snapshots"), { recursive: true, force: true });
      const installed = await manager.install("@acme/forms", admin);
      expect(installed.restorable).toMatchObject({ version: "1.0.0", available: false });
      await expect(manager.restoreData("@acme/forms", admin)).rejects.toThrow(
        /not on this server: a restored backup does not bring copies back/,
      );
    },
  );

  it("offers no copy once its tables changed again after the deletion", async () => {
    const manager = plugins({ forms: forms() });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await manager.activate("@acme/forms", admin);
    await manager.uninstall("@acme/forms", { ...admin, deleteData: true, confirm: true });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await manager.activate("@acme/forms", admin);
    await manager.deactivate("@acme/forms", admin);
    expect((await manager.list(admin))[0]?.restorable).toBeNull();
    // The copy stays in System until it is deleted there.
    expect(await manager.snapshots(admin)).toHaveLength(1);
  });

  describe("settings and secrets (ADR 0039)", () => {
    const withSettings = {
      ...formsManifest,
      permissions: { ...formsManifest.permissions, settings: true },
      settings: [
        { name: "apiUrl", label: "API URL", type: "url", default: "https://example.com" },
        { name: "retries", label: "Retries", type: "number", integer: true },
      ],
      secrets: [{ name: "apiKey", label: "API key", env: "ACME_FORMS_KEY" }],
    };
    // Keeps its context, to read its settings as the plugin does.
    const keeper = `export default {
  async activate(context) {
    globalThis.__formsContext = context;
    globalThis.__formsSeen = {
      apiUrl: context.settings.get("apiUrl"),
      retries: context.settings.get("retries"),
      apiKey: await context.settings.secret("apiKey").catch((error) => error.message),
    };
  },
};
`;
    const live = () =>
      (globalThis as unknown as { __formsContext: PluginContext }).__formsContext.settings;
    const seenAtActivation = () => (globalThis as unknown as { __formsSeen: unknown }).__formsSeen;
    const key = (name: string) => `plugin.@acme/forms.${name}`;
    async function running(
      options: Parameters<typeof plugins>[1] = {},
      before: () => Promise<unknown> = async () => {},
    ): Promise<Plugins> {
      const manager = plugins({ forms: forms("1.0.0", withSettings, keeper) }, options);
      await before();
      await manager.install("@acme/forms", admin);
      await manager.approve("@acme/forms", admin);
      await manager.activate("@acme/forms", admin);
      return manager;
    }

    it("registers them from plugin.json, installed or not, as plugin.<name>.<setting>", async () => {
      plugins({ forms: forms("1.0.0", withSettings, keeper) });
      expect(
        settings.registry
          .list()
          .map((definition) => definition.key)
          .filter((k) => k.startsWith("plugin.")),
      ).toEqual([key("apiKey"), key("apiUrl"), key("retries")]);
      expect(await settings.value(key("apiUrl"))).toBe("https://example.com");
      expect(await settings.value(key("retries"))).toBeNull();
      await expect(settings.update({ [key("retries")]: 2.5 }, admin)).rejects.toBeInstanceOf(
        ValidationError,
      );
      await expect(settings.update({ [key("apiKey")]: "by value" }, { ...admin })).rejects.toThrow(
        /encryption key/,
      );
    });

    it("gives the plugin its values from a snapshot that follows changes, and its secrets", async () => {
      // The variable it suggests is not read until the secret points to it, as the core's.
      await running({ changes: createChangeEvents(), env: { ACME_FORMS_KEY: "s3cret" } }, () =>
        settings.update({ [key("apiKey")]: { $env: "ACME_FORMS_KEY" } }, admin),
      );
      expect(seenAtActivation()).toEqual({
        apiUrl: "https://example.com",
        retries: null,
        apiKey: "s3cret",
      });

      await settings.update({ [key("apiUrl")]: "https://acme.test" }, admin);
      await vi.waitFor(() => expect(live().get("apiUrl")).toBe("https://acme.test"));

      await live().set({ retries: 3 });
      expect(live().get("retries")).toBe(3);
      expect(await settings.value(key("retries"))).toBe(3);
      await expect(live().set({ retries: "three" })).rejects.toBeInstanceOf(ValidationError);
      expect(() => live().get("other")).toThrow(/declares no setting "other"/);
      await expect(live().secret("apiUrl")).rejects.toThrow(/declares no secret "apiUrl"/);
    });

    it("lets the plugin store a secret it makes, encrypted, and say where one stands", async () => {
      await running({ encryption: parseEncryptionKey(generateEncryptionKey()) });
      expect(await live().secretStatus("apiKey")).toEqual({ source: null, available: false });
      await live().setSecret("apiKey", "made-by-the-plugin");
      expect(await live().secretStatus("apiKey")).toEqual({
        source: "encrypted",
        available: true,
      });
      expect(await live().secret("apiKey")).toBe("made-by-the-plugin");
      // Never the value: the admin's list shows where it stands.
      expect(JSON.stringify(await settings.list(admin))).not.toContain("made-by-the-plugin");
      await expect(live().setSecret("apiKey", "")).rejects.toThrow(/takes a text value/);
      await expect(live().setSecret("apiUrl", "x")).rejects.toThrow(/declares no secret "apiUrl"/);
    });

    it("refuses a secret the plugin makes without an encryption key, or locked in cms.config.ts", async () => {
      await running({ env: { ACME_FORMS_KEY: "s3cret" } });
      await expect(live().setSecret("apiKey", "made")).rejects.toThrow(/encryption key/);
      expect(await live().secretStatus("apiKey")).toEqual({ source: null, available: false });
    });

    it("tells the plugin a secret is missing, without stopping it", async () => {
      await running();
      expect(seenAtActivation()).toMatchObject({
        apiKey: `The secret setting "${key("apiKey")}" is not configured`,
      });
    });

    it("keeps what cms.config.ts locks, for the plugin too", async () => {
      await running({ locked: { [key("apiUrl")]: "https://locked.test" } });
      expect(live().get("apiUrl")).toBe("https://locked.test");
      await expect(live().set({ apiUrl: "https://other.test" })).rejects.toThrow(
        /is set in cms\.config\.ts/,
      );
    });

    it("deletes them with the data on uninstall, after the dry run lists them", async () => {
      const manager = await running();
      await live().set({ retries: 3 });
      expect(await manager.uninstall("@acme/forms", { ...admin, deleteData: true })).toEqual({
        status: "needsConfirmation",
        tables: [{ table: "cms_p_acme_forms_submissions", rows: 0 }],
        settings: [key("retries")],
        jobs: 0,
        redirects: 0,
        content: [],
      });
      await manager.uninstall("@acme/forms", { ...admin, deleteData: true, confirm: true });
      expect(await settings.value(key("retries"))).toBeNull();
    });

    it("keeps them when uninstalling without deleting the data", async () => {
      const manager = await running();
      await live().set({ retries: 3 });
      await manager.uninstall("@acme/forms", admin);
      expect(await settings.value(key("retries"))).toBe(3);
    });
  });

  it("refuses to activate a plugin with routes but without api:routes", async () => {
    const routes = `export default { routes: [{ method: "GET", path: "/ping", summary: "Ping",
      access: "public", response: { kind: "empty" }, handler: () => undefined }] };\n`;
    const manager = plugins({ forms: forms("1.0.0", formsManifest, routes) });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await expect(manager.activate("@acme/forms", admin)).rejects.toThrow(
      'Its routes need the api:routes permission: The plugin "@acme/forms" has no permission "api:routes"',
    );
    expect(manager.runningRoutes()).toEqual([]);
  });

  it("refuses to activate a plugin with a head but without render:head", async () => {
    const module = `export default { head: () => [] };\n`;
    const manager = plugins({ forms: forms("1.0.0", formsManifest, module) });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await expect(manager.activate("@acme/forms", admin)).rejects.toThrow(
      'Its head needs the render:head permission: The plugin "@acme/forms" has no permission "render:head"',
    );
  });

  it("refuses to activate a plugin with visitor dimensions but without cache:visitor", async () => {
    const module = `export default { visitor: { level: () => "free" } };\n`;
    const manager = plugins({ forms: forms("1.0.0", formsManifest, module) });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await expect(manager.activate("@acme/forms", admin)).rejects.toThrow(
      'Its visitor dimensions need the cache:visitor permission: The plugin "@acme/forms" has no permission "cache:visitor"',
    );
    expect(manager.runningDimensions()).toEqual([]);
  });

  it("refuses visitor dimensions the module and plugin.json do not agree on", async () => {
    const manifest = {
      ...formsManifest,
      namespace: "acme-forms",
      permissions: { ...formsManifest.permissions, "cache:visitor": true },
      visitor: { level: { values: ["free", "pro"], anonymous: "free" } },
    };
    const wrong = `export default { visitor: { tier: () => "free" } };\n`;
    const manager = plugins({ forms: forms("1.0.0", manifest, wrong) });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await expect(manager.activate("@acme/forms", admin)).rejects.toThrow(
      "Its visitor dimensions do not match plugin.json: no resolver for level; resolvers for dimensions plugin.json does not declare: tier",
    );
  });

  it("runs the visitor dimensions of an active plugin, named after its namespace", async () => {
    const manifest = {
      ...formsManifest,
      namespace: "acme-forms",
      permissions: { ...formsManifest.permissions, "cache:visitor": true },
      visitor: { level: { values: ["free", "pro"], anonymous: "free" } },
    };
    const right = `export default { visitor: { level: (user) => (user.id === "u1" ? "pro" : "free") } };\n`;
    const fixed = plugins({ forms: forms("1.0.0", manifest, right) });
    await fixed.install("@acme/forms", admin);
    await fixed.approve("@acme/forms", admin);
    await fixed.activate("@acme/forms", admin);
    const [dimension] = fixed.runningDimensions();
    expect(dimension).toMatchObject({
      plugin: "@acme/forms",
      name: "acme-forms:level",
      values: ["free", "pro"],
      anonymous: "free",
    });
    expect(await dimension?.resolve({ id: "u1", role: "member" })).toBe("pro");
    await fixed.deactivate("@acme/forms", admin);
    expect(fixed.runningDimensions()).toEqual([]);
  });

  it("refuses to activate a plugin with admin code but without admin:ui", async () => {
    const adminCode = {
      pages: [
        {
          name: "inbox",
          label: { label: "Inbox" },
          capability: "content:edit",
          module: "./admin/inbox.js",
        },
      ],
    };
    const manager = plugins({
      forms: {
        ...forms("1.0.0", { ...formsManifest, admin: adminCode }),
        files: {
          ...forms("1.0.0", { ...formsManifest, admin: adminCode }).files,
          extra: {
            "admin/inbox.js":
              'import { jsx } from "react/jsx-runtime";\nexport default () => jsx("p", {});\n',
          },
        },
      },
    });
    // plugin.json itself is refused: nothing of it is installed or activated.
    await expect(manager.install("@acme/forms", admin)).rejects.toThrow(
      'The plugin "@acme/forms" cannot be used: A plugin with admin code needs the admin:ui permission',
    );
    await expect(manager.activate("@acme/forms", admin)).rejects.toThrow(/cannot be used/);
    expect(manager.runningAdmin()).toEqual([]);
  });

  it("installs admin code that imports only the shared names, serves its modules and lists them while it runs (ADR 0037)", async () => {
    const manifest = {
      ...formsManifest,
      namespace: "acme-forms",
      permissions: { ...formsManifest.permissions, "admin:ui": true },
      blocks: { signup: { label: { label: "Signup" }, attrs: [] } },
      admin: {
        pages: [
          {
            name: "inbox",
            label: { label: "Inbox" },
            capability: "content:edit",
            module: "./admin/inbox.js",
          },
        ],
        slots: [{ slot: "entry.sidebar", module: "./admin/inbox.js", collections: ["posts"] }],
        blockEditors: { signup: "./admin/signup.js" },
        files: ["./admin/shared.js"],
      },
    };
    const page =
      'import { jsx } from "react/jsx-runtime";\nimport { n } from "./shared.js";\nexport default () => jsx("p", { children: n });\n';
    const module = `export default { blocks: { signup: { render: () => null } } };\n`;
    const good = forms("1.0.0", manifest, module);
    const manager = plugins({
      forms: {
        ...good,
        files: {
          ...good.files,
          extra: {
            "admin/inbox.js": page,
            "admin/signup.js": page,
            "admin/shared.js": "export const n = 1;\n",
          },
        },
      },
    });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await manager.activate("@acme/forms", admin);
    const [running] = manager.runningAdmin();
    expect(running).toMatchObject({
      name: "@acme/forms",
      pages: [
        {
          name: "inbox",
          capability: "content:edit",
          url: expect.stringMatching(/\/admin\/inbox\.js$/),
        },
      ],
      slots: [{ slot: "entry.sidebar", collections: ["posts"] }],
      blockEditors: { "acme-forms/signup": expect.stringMatching(/\/admin\/signup\.js$/) },
    });
    // Served as the plugin's files, the chunk too, under one hash so relative imports resolve.
    const served = manager.runningAssets()[0]?.assets;
    const url = running?.pages[0]?.url ?? "";
    expect(served?.files.get(url)?.type).toMatch(/javascript/);
    expect(served?.files.get(url.replace("inbox.js", "shared.js"))).toBeDefined();
    await manager.deactivate("@acme/forms", admin);
    expect(manager.runningAdmin()).toEqual([]);
  });

  it("refuses to install admin code with its own React, naming the file and what to do", async () => {
    const manifest = {
      ...formsManifest,
      permissions: { ...formsManifest.permissions, "admin:ui": true },
      admin: {
        pages: [
          {
            name: "inbox",
            label: { label: "Inbox" },
            capability: "content:edit",
            module: "./admin/inbox.js",
          },
        ],
      },
    };
    const copy = forms("1.0.0", manifest);
    const manager = plugins({
      forms: {
        ...copy,
        files: {
          ...copy.files,
          extra: {
            "admin/inbox.js":
              'var l = Symbol.for("react.lazy");\nvar i = {}; i.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = 1;\nexport default l;\n',
          },
        },
      },
    });
    await expect(manager.install("@acme/forms", admin)).rejects.toThrow(
      'The plugin "@acme/forms" cannot be used: ./admin/inbox.js:1:21: The module bundles its own copy of React: the admin shares one. Mark react as external in your build, so the import map gives it',
    );
  });

  it("refuses to activate a plugin with public forms but without forms:public", async () => {
    const module = `export default { antispam: () => false };\n`;
    const manager = plugins({ forms: forms("1.0.0", formsManifest, module) });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await expect(manager.activate("@acme/forms", admin)).rejects.toThrow(
      'Its public forms need the forms:public permission: The plugin "@acme/forms" has no permission "forms:public"',
    );
  });

  it("refuses to activate a plugin with webhooks but without webhooks:incoming", async () => {
    const hooks = `export default { webhooks: [{ path: "/stripe", summary: "Stripe", handler: () => undefined }] };\n`;
    const manager = plugins({ forms: forms("1.0.0", formsManifest, hooks) });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await expect(manager.activate("@acme/forms", admin)).rejects.toThrow(
      'Its webhooks need the webhooks:incoming permission: The plugin "@acme/forms" has no permission "webhooks:incoming"',
    );
    expect(manager.runningRoutes()).toEqual([]);
  });

  it("gives the running plugins' routes with their context, until they stop", async () => {
    const routes = `export default { routes: [{ method: "GET", path: "/ping", summary: "Ping",
      access: "public", response: { kind: "empty" }, handler: () => undefined }] };\n`;
    const manifest = {
      ...formsManifest,
      permissions: { ...formsManifest.permissions, "api:routes": true },
    };
    const manager = plugins({ forms: forms("1.0.0", manifest, routes) });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await manager.activate("@acme/forms", admin);
    const [running] = manager.runningRoutes();
    expect(running?.name).toBe("@acme/forms");
    expect(running?.routes.map((route) => `${route.method} ${route.path}`)).toEqual(["GET /ping"]);
    expect(running?.context.plugin.name).toBe("@acme/forms");
    await manager.deactivate("@acme/forms", admin);
    expect(manager.runningRoutes()).toEqual([]);
  });

  it("asks for approval again when an update adds a permission or widens one", async () => {
    const first = plugins({ forms: forms() });
    await first.install("@acme/forms", admin);
    await first.approve("@acme/forms", admin);
    await first.activate("@acme/forms", admin);
    await first.stop();
    const widened = {
      ...formsManifest,
      permissions: {
        ...formsManifest.permissions,
        "content:read": { collections: ["posts", "pages"] },
      },
    };
    const updated = plugins({ "forms-1.1": forms("1.1.0", widened) });
    expect(await updated.activate("@acme/forms", admin)).toEqual({
      status: "needsApproval",
      permissions: ["content:read"],
    });
    await updated.approve("@acme/forms", admin);
    expect(await updated.activate("@acme/forms", admin)).toEqual({ status: "active" });
    expect(seen()["forms-1.1.0"]).toEqual(["activate 1.1.0"]);
  });

  it("waits, still active, after a deployment that asks for more, and starts once approved", async () => {
    const first = plugins({ forms: forms() });
    await first.install("@acme/forms", admin);
    await first.approve("@acme/forms", admin);
    await first.activate("@acme/forms", admin);
    await first.stop();
    const widened = {
      ...formsManifest,
      permissions: { ...formsManifest.permissions, jobs: true },
    };
    const deployed = plugins({ "forms-1.1": forms("1.1.0", widened) });
    await deployed.boot();
    const waiting = (await deployed.list(admin)).find((plugin) => plugin.name === "@acme/forms");
    expect(waiting).toMatchObject({ status: "active", running: false, unapproved: ["jobs"] });
    expect(waiting?.failure).toMatch(/waits for an admin to approve its new permissions: jobs/);
    await deployed.approve("@acme/forms", admin);
    expect(
      (await deployed.list(admin)).find((plugin) => plugin.name === "@acme/forms"),
    ).toMatchObject({ status: "active", running: true, unapproved: [] });
    expect(seen()["forms-1.1.0"]).toEqual(["activate 1.1.0"]);
  });

  it("needs a confirmation when the new version's tables drop data", async () => {
    const first = plugins({ forms: forms() });
    await first.install("@acme/forms", admin);
    await first.approve("@acme/forms", admin);
    await first.activate("@acme/forms", admin);
    await first.stop();
    const dropped = { ...formsManifest, permissions: { tables: true }, tables: {} };
    const next = plugins({ "forms-2": forms("2.0.0", dropped, "export default {};") });
    const result = await next.activate("@acme/forms", admin);
    expect(result.status).toBe("needsConfirmation");
    expect(await next.activate("@acme/forms", { ...admin, confirm: true })).toEqual({
      status: "active",
    });
  });

  it.each([
    [
      "fails to import",
      'throw new Error("<b>boom</b> " + "x".repeat(400));',
      /failed to activate\. The module failed to load: <b>boom<\/b> x+…$/,
    ],
    ["exports something else", "export default 42;", /not definePlugin/],
    [
      "throws in activate",
      'export default { activate() { throw new Error("no database"); } };',
      /Its activate failed: no database/,
    ],
    [
      "uses a context at import, where there is none",
      "await context.tables.select('submissions', {}); export default {};",
      /The module failed to load: context is not defined/,
    ],
    [
      "never finishes activating",
      "export default { activate: () => new Promise(() => {}) };",
      /activate did not finish within 0.05 s/,
    ],
  ])("leaves a plugin that %s deactivated, with a notice", async (_label, module, message) => {
    // A short timeout only where it is the point: under a full parallel run,
    // importing a module can take longer than 50 ms.
    const timeoutMs = message.source.includes("did not finish") ? 50 : 5000;
    const manager = plugins({ broken: { name: "broken", files: { module } } }, { timeoutMs });
    await manager.install("broken", admin);
    let error = await manager.activate("broken", admin).catch((e: unknown) => e);
    // The same 50 ms bound the import: under load it can run out first. The
    // module is cached by then, so a second try reaches activate.
    if (error instanceof Error && /The module did not finish/.test(error.message)) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      error = await manager.activate("broken", admin).catch((e: unknown) => e);
    }
    expect(error).toBeInstanceOf(PluginLoadError);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message.length).toBeLessThan(400);
    const [state] = await manager.list(admin);
    expect(state).toMatchObject({ status: "inactive", running: false });
    expect(state?.failure).not.toBeNull();
    const notices = await readSiteNotices(sessionOf(test.database));
    expect(notices.map((n) => [n.code, n.subject])).toEqual([["plugin_failed", "plugin:broken"]]);
  });

  it("leaves a plugin whose tables cannot be migrated deactivated, saying so", async () => {
    const manager = plugins({ forms: forms() });
    await manager.install("@acme/forms", admin);
    await manager.approve("@acme/forms", admin);
    await executeTestStatement(
      test.database,
      "CREATE TABLE cms_p_acme_forms_submissions (id text)",
    );
    const error = await manager.activate("@acme/forms", admin).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(
      /Its tables could not be migrated: The table "cms_p_acme_forms_submissions" already exists/,
    );
    expect(seen()).toEqual({});
    const notices = await readSiteNotices(sessionOf(test.database));
    expect(notices[0]?.message).toMatch(/Its tables could not be migrated/);
  });

  it("boots the active plugins: one that fails is left deactivated and the site boots", async () => {
    const setup = plugins({
      forms: forms(),
      notes: { name: "notes", files: { module: recordingModule("notes") } },
    });
    for (const name of ["@acme/forms", "notes"]) {
      await setup.install(name, admin);
      await setup.approve(name, admin);
      await setup.activate(name, admin);
    }
    await setup.stop();
    for (const key of Object.keys(seen())) delete seen()[key];

    const boot = plugins({
      // Another folder: Node keeps the module of a path and version it imported once.
      "forms-broken": forms("1.0.0", formsManifest, 'throw new Error("broken on disk");'),
      notes: { name: "notes", files: { module: recordingModule("notes") } },
    });
    await boot.boot();
    expect(seen()).toEqual({ notes: ["activate 1.0.0"] });
    const states = await boot.list(admin);
    expect(states.map((p) => [p.name, p.status, p.running])).toEqual([
      ["@acme/forms", "inactive", false],
      ["notes", "active", true],
    ]);
    expect(states[0]?.failure).toMatch(/broken on disk/);
  });

  it("loads only the bundled plugins in safe mode, and keeps the others active for later", async () => {
    const setup = plugins({
      forms: forms(),
      pages: {
        name: "@coreleaf/plugin-pages",
        bundled: true,
        files: { module: recordingModule("pages") },
      },
    });
    for (const name of ["@acme/forms", "@coreleaf/plugin-pages"]) {
      await setup.install(name, admin);
      await setup.approve(name, admin);
      await setup.activate(name, admin);
    }
    await setup.stop();
    for (const key of Object.keys(seen())) delete seen()[key];

    const safe = plugins(
      {
        forms: forms(),
        pages: {
          name: "@coreleaf/plugin-pages",
          bundled: true,
          files: { module: recordingModule("pages") },
        },
      },
      { safeMode: true },
    );
    expect(safe.safeMode).toBe(true);
    await safe.boot();
    expect(seen()).toEqual({ pages: ["activate 1.0.0"] });
    const states = await safe.list(admin);
    expect(states.map((p) => [p.name, p.status, p.running])).toEqual([
      ["@acme/forms", "active", false],
      ["@coreleaf/plugin-pages", "active", true],
    ]);
    await expect(safe.activate("@acme/forms", admin)).rejects.toThrow(/safe mode/);
    expect(
      logs.some((line) => line.includes('Safe mode: the plugin "@acme/forms" is not loaded')),
    ).toBe(true);
  });

  it("grants a bundled plugin's new permissions with the core's update, and says so in System until its next version", async () => {
    const bundled = (version: string, manifest: Record<string, unknown> = formsManifest) => ({
      ...forms(version, manifest),
      bundled: true,
    });
    const granted = async () =>
      (await readSiteNotices(sessionOf(test.database))).filter(
        (notice) => notice.code === "bundled_permissions_granted",
      );
    await plugins({ forms: bundled("1.0.0") }).boot();
    expect(await granted()).toEqual([]);

    const widened = { ...formsManifest, permissions: { ...formsManifest.permissions, jobs: true } };
    const updated = plugins({ "forms-1.1": bundled("1.1.0", widened) });
    await updated.boot();
    // It runs: no approval waits, as it would for an uploaded plugin.
    expect(
      (await updated.list(admin)).find((plugin) => plugin.name === "@acme/forms"),
    ).toMatchObject({ status: "active", running: true, unapproved: [] });
    expect(seen()["forms-1.1.0"]).toEqual(["activate 1.1.0"]);
    expect(await granted()).toEqual([
      {
        code: "bundled_permissions_granted",
        subject: "plugin:@acme/forms@1.1.0",
        message:
          "@acme/forms 1.1.0 came with the core's update and was granted its new permissions: jobs. Deactivate it in Plugins if the site should not allow them",
      },
    ]);
    // A restart on the same version keeps the notice; the next version clears it.
    await plugins({ "forms-1.1": bundled("1.1.0", widened) }).boot();
    expect(await granted()).toHaveLength(1);
    await plugins({ "forms-1.2": bundled("1.2.0", widened) }).boot();
    expect(await granted()).toEqual([]);

    // Deactivating it clears the notice; a deactivated one waits for an approval when activated.
    const more = { ...widened, permissions: { ...widened.permissions, "api:routes": true } };
    const again = plugins({ "forms-1.3": bundled("1.3.0", more) });
    await again.boot();
    expect(await granted()).toHaveLength(1);
    await again.deactivate("@acme/forms", admin);
    expect(await granted()).toEqual([]);
    const most = { ...more, permissions: { ...more.permissions, "admin:ui": true } };
    const off = plugins({ "forms-1.4": bundled("1.4.0", most) });
    await off.boot();
    expect(await granted()).toEqual([]);
    expect(await off.activate("@acme/forms", admin)).toEqual({
      status: "needsApproval",
      permissions: ["admin:ui"],
    });
  });

  it("installs and activates a bundled plugin the site never recorded, and then keeps what an admin chose", async () => {
    const packages = {
      kit: { name: "@acme/kit", bundled: true, files: { module: recordingModule("kit") } },
      other: { name: "@acme/other" },
    };
    await plugins(packages).boot();
    expect(seen()["kit"]).toEqual(["activate 1.0.0"]);
    let listed = await plugins(packages).list(admin);
    expect(listed.find((plugin) => plugin.name === "@acme/kit")?.status).toBe("active");
    // Not bundled: never installed on its own.
    expect(listed.find((plugin) => plugin.name === "@acme/other")?.status).toBe("available");

    const manager = plugins(packages);
    await manager.boot();
    await manager.deactivate("@acme/kit", admin);
    await plugins(packages).boot();
    listed = await plugins(packages).list(admin);
    expect(listed.find((plugin) => plugin.name === "@acme/kit")?.status).toBe("inactive");

    await plugins(packages).uninstall("@acme/kit", admin);
    await plugins(packages).boot();
    listed = await plugins(packages).list(admin);
    expect(listed.find((plugin) => plugin.name === "@acme/kit")?.status).toBe("uninstalled");
  });

  it("is only for those who manage plugins", async () => {
    const manager = plugins({ forms: forms() });
    await expect(manager.list(editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(manager.install("@acme/forms", editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(manager.activate("@acme/forms", editor)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await manager.list(admin)).toHaveLength(1);
  });

  it("refuses a plugin with a problem before any of its code runs", async () => {
    const manager = plugins({
      bad: {
        name: "bad",
        files: {
          manifest: { permissions: { "http:fetch": {} } },
          module: 'globalThis.__cmsPluginsTest.bad = ["imported"]; export default {};',
        },
      },
    });
    const [state] = await manager.list(admin);
    expect(state?.problem?.field).toBe("plugin.json permissions.http:fetch.hosts");
    await expect(manager.install("bad", admin)).rejects.toThrow(/cannot be used/);
    expect(seen()).toEqual({});
  });

  describe("blocks", () => {
    const heroManifest = (namespace = "acme-sections") => ({
      namespace,
      blocks: {
        hero: {
          label: { label: "Hero" },
          attrs: [{ name: "heading", label: "Heading", type: "text", required: true }],
        },
      },
    });
    const heroModule =
      'export default { blocks: { hero: { render: ({ node }) => "hero " + node.attrs.heading } } };\n';
    const page = (attrs: Record<string, unknown>): ContentDocument => ({
      type: "doc",
      version: 1,
      content: [{ type: "acme-sections/hero", attrs }],
    });

    it("registers an installed plugin's blocks, and renders them only while it runs", async () => {
      const content = createBaseContentRegistry();
      const manager = plugins(
        {
          sections: {
            name: "@acme/sections",
            files: { manifest: heroManifest(), module: heroModule },
          },
        },
        { content },
      );
      expect(content.documentSchema.safeParse(page({})).success).toBe(false);
      await manager.install("@acme/sections", admin);
      expect(manager.blockTypes("@acme/sections")).toEqual(["acme-sections/hero"]);
      expect(content.documentSchema.safeParse(page({ heading: "Hi" })).success).toBe(true);
      expect(content.documentSchema.safeParse(page({ heading: 1 })).success).toBe(false);
      const hidden = manager.blockRenders()["acme-sections/hero"];
      expect(
        hidden?.({
          node: { type: "x", attrs: { heading: "Hi" } },
          children: null,
          context: { media: () => undefined },
        }),
      ).toBeNull();

      await manager.activate("@acme/sections", admin);
      const shown = manager.blockRenders()["acme-sections/hero"];
      expect(
        shown?.({
          node: { type: "x", attrs: { heading: "Hi" } },
          children: null,
          context: { media: () => undefined },
        }),
      ).toBe("hero Hi");

      await manager.deactivate("@acme/sections", admin);
      expect(manager.blockRenders()["acme-sections/hero"]).toBe(hidden);
      // Kept and validated while it is deactivated: documents keep its blocks.
      expect(content.documentSchema.safeParse(page({ heading: "Hi" })).success).toBe(true);

      await manager.uninstall("@acme/sections", admin);
      expect(manager.blockRenders()).toEqual({});
      expect(content.documentSchema.safeParse(page({ heading: "Hi" })).success).toBe(false);
    });

    it("registers the blocks of installed plugins at boot, active or not, without their code", async () => {
      const content = createBaseContentRegistry();
      const packages = {
        sections: {
          name: "@acme/sections",
          files: { manifest: heroManifest(), module: heroModule },
        },
      };
      await plugins(packages).install("@acme/sections", admin);
      const rebooted = plugins(packages, { content });
      await rebooted.boot();
      expect(content.documentSchema.safeParse(page({ heading: "Hi" })).success).toBe(true);
      expect(
        rebooted.blockRenders()["acme-sections/hero"]?.({
          node: { type: "x" },
          children: null,
          context: { media: () => undefined },
        }),
      ).toBeNull();
    });

    it("refuses a module whose renders do not match plugin.json, leaving it deactivated", async () => {
      const manager = plugins({
        sections: {
          name: "@acme/sections",
          files: {
            manifest: heroManifest(),
            module: "export default { blocks: { banner: { render: () => null } } };\n",
          },
        },
      });
      await manager.install("@acme/sections", admin);
      await expect(manager.activate("@acme/sections", admin)).rejects.toThrow(
        "Its blocks do not match plugin.json: no render for hero; renders for blocks plugin.json does not declare: banner",
      );
      expect((await manager.list(admin))[0]).toMatchObject({ status: "inactive", running: false });
    });

    it("refuses to activate a plugin whose listed file is missing", async () => {
      const manager = plugins({
        sections: {
          name: "@acme/sections",
          files: {
            manifest: {
              ...heroManifest(),
              assets: [{ path: "./dist/hero.css", uses: { blocks: ["hero"] } }],
            },
            module: heroModule,
          },
        },
      });
      await manager.install("@acme/sections", admin);
      await expect(manager.activate("@acme/sections", admin)).rejects.toThrow(
        /Its files could not be read: /,
      );
      expect(manager.runningAssets()).toEqual([]);
    });

    it("refuses a namespace another package holds, and an update that changes it", async () => {
      const content = createBaseContentRegistry();
      const manager = plugins(
        {
          sections: {
            name: "@acme/sections",
            files: { manifest: heroManifest(), module: heroModule },
          },
          copy: {
            name: "@other/sections",
            files: { manifest: heroManifest(), module: heroModule },
          },
        },
        { content },
      );
      await manager.install("@acme/sections", admin);
      await expect(manager.install("@other/sections", admin)).rejects.toThrow(
        'The namespace "acme-sections" of its blocks is used by the plugin "@acme/sections"',
      );
      const renamed = plugins(
        {
          sections: {
            name: "@acme/sections",
            files: {
              pkg: { version: "2.0.0" },
              manifest: { ...heroManifest("acme-blocks"), version: "2.0.0" },
              module: heroModule,
            },
          },
        },
        { content: createBaseContentRegistry() },
      );
      await expect(renamed.activate("@acme/sections", admin)).rejects.toThrow(
        'plugin.json: namespace: it was "acme-sections" and cannot change',
      );
    });

    it("counts the entries that use a deactivated plugin's blocks: its dry run, System, and after saves", async () => {
      const content = createBaseContentRegistry();
      const changes = createChangeEvents();
      const registry = await createSchemaRegistry({
        database: test.database,
        collections: [
          posts,
          {
            slug: "articles",
            labels: { singular: "Article", plural: "Articles" },
            fields: [
              { name: "title", label: "Title", type: "text" },
              { name: "body", label: "Body", type: "richText" },
            ],
          },
        ],
      });
      entries = createEntriesService({ database: test.database, registry, content, changes });
      const manager = plugins(
        {
          sections: {
            name: "@acme/sections",
            files: { manifest: heroManifest(), module: heroModule },
          },
        },
        { content, changes },
      );
      await manager.install("@acme/sections", admin);
      await manager.activate("@acme/sections", admin);
      // Nested in a list: found at any depth.
      const nested = {
        type: "doc",
        version: 1,
        content: [
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [
                  { type: "paragraph" },
                  { type: "acme-sections/hero", attrs: { heading: "In" } },
                ],
              },
            ],
          },
        ],
      };
      const one = await entries.create(
        "articles",
        { values: { title: "One", body: page({ heading: "Hi" }) }, status: "published" },
        system,
      );
      await entries.create(
        "articles",
        { values: { title: "Two", body: nested }, status: "published" },
        system,
      );
      await entries.create("articles", { values: { title: "Three" }, status: "published" }, system);

      expect(await manager.deactivationPlan("@acme/sections", admin)).toEqual({
        blockUses: 2,
        routes: [],
      });
      const hidden = async () =>
        (await readSiteNotices(sessionOf(test.database))).filter(
          (notice) => notice.code === "plugin_blocks_hidden",
        );
      expect(await hidden()).toEqual([]);

      await manager.deactivate("@acme/sections", admin);
      expect(await hidden()).toEqual([
        expect.objectContaining({ subject: "plugin:@acme/sections", count: 2 }),
      ]);

      // A save that drops the block recounts, once the save is done.
      await entries.update(
        "articles",
        one.id,
        { values: { body: { type: "doc", version: 1, content: [] } } },
        system,
      );
      await manager.settled();
      expect((await hidden())[0]?.count).toBe(1);

      await manager.activate("@acme/sections", admin);
      expect(await hidden()).toEqual([]);
    });
  });
});
