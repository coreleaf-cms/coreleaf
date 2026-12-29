import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { type SettingDefinition, SYSTEM_ACTOR } from "@coreleaf/core";
import { ConfigInvalidDetailsSchema } from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { run } from "../cli.ts";
import { readConfigFolder, writeConfigFolder } from "../config-folder.ts";
import {
  ADMIN,
  bootTestServer,
  changeDefinition,
  errorOf,
  SECRET,
  signInAdmin,
  signInAs,
  testFolder,
} from "../test-helpers.ts";

const notes = {
  slug: "notes",
  labels: { singular: "Note", plural: "Notes" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "body", label: "Body", type: "text" },
  ],
};

interface Status {
  drift: boolean;
  lastSync: { action: string } | null;
}
interface Imported {
  status: string;
  planHash: string;
  items: { slug: string; action: string; destructive: boolean }[];
  ignored: string[];
}

describe("config routes", () => {
  it("reports the media storage and whether images are processed", async () => {
    const warn = vi.fn();
    const server = await bootTestServer(
      {},
      { images: null, logger: { info: vi.fn(), warn, error: vi.fn() } },
    );
    const admin = await signInAdmin(server);
    expect((await admin.get<{ media: unknown }>("/api/config/status")).body.media).toEqual({
      storage: "local",
      processing: "unavailable",
      otherStorages: [],
    });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Media processing is unavailable/));

    const processed = await signInAdmin(await bootTestServer());
    expect(
      (await processed.get<{ media: { processing: string } }>("/api/config/status")).body.media
        .processing,
    ).toBe("available");
  });

  it("exports to the config folder and reports drift", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    expect((await admin.get<Status>("/api/config/status")).body).toMatchObject({
      drift: true,
      lastSync: null,
    });
    await changeDefinition(admin, "POST", "/api/schema/collections", notes);
    const exported = await admin.post<{ written: string[] }>("/api/config/export");
    expect(exported.status).toBe(200);
    expect(exported.body.written).toEqual(["collections/notes.json", "settings.json"]);
    const file = JSON.parse(readFileSync(join(server.configDir, "collections/notes.json"), "utf8"));
    expect(file.collection.slug).toBe("notes");
    expect((await admin.get<Status>("/api/config/status")).body).toMatchObject({
      drift: false,
      lastSync: { action: "export" },
    });

    const editor = await signInAs(server, "editor");
    for (const res of [
      await editor.get("/api/config/status"),
      await editor.post("/api/config/export"),
      await editor.post("/api/config/import?dryRun=true"),
    ]) {
      expect(res.status).toBe(403);
      expect(errorOf(res).details).toEqual({ capability: "config:manage" });
    }
  });

  it("imports another site's export, asking to confirm destructive changes", async () => {
    const a = await bootTestServer();
    const adminA = await signInAdmin(a);
    await changeDefinition(adminA, "POST", "/api/schema/collections", notes);
    await adminA.post("/api/config/export");

    const b = await bootTestServer({ CMS_CONFIG_DIR: a.configDir });
    const adminB = await signInAdmin(b);
    // Applying needs the plan's hash.
    const unplanned = await adminB.post("/api/config/import");
    expect(unplanned.status).toBe(400);
    expect(errorOf(unplanned).issues).toEqual([
      expect.objectContaining({ path: ["query", "expectedPlanHash"] }),
    ]);
    const planned = await adminB.post<Imported>("/api/config/import?dryRun=true");
    expect(planned.body.status).toBe("planned");
    expect(b.registry.collections.get("notes")).toBeUndefined();

    const imported = await adminB.post<Imported>(
      `/api/config/import?expectedPlanHash=${planned.body.planHash}`,
    );
    expect(imported.status).toBe(200);
    expect(imported.body.items).toEqual([
      expect.objectContaining({ slug: "notes", action: "create" }),
    ]);
    // The running server serves the imported collection at once.
    const created = await adminB.post("/api/collections/notes/entries", {
      values: { title: "Hello", body: "World" },
    });
    expect(created.status).toBe(201);
    expect((await adminB.get<Status>("/api/config/status")).body.drift).toBe(false);

    // Dropping a field with content needs ?confirm=true.
    const withoutBody = { ...notes, fields: notes.fields.slice(0, 1) };
    await changeDefinition(adminA, "PUT", "/api/schema/collections/notes", {
      definition: withoutBody,
      confirm: true,
    });
    await adminA.post("/api/config/export");
    const plan = (await adminB.post<Imported>("/api/config/import?dryRun=true")).body;
    const refused = await adminB.post(`/api/config/import?expectedPlanHash=${plan.planHash}`);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe("migration_needs_confirmation");
    const confirmed = await adminB.post<Imported>(
      `/api/config/import?confirm=true&expectedPlanHash=${plan.planHash}`,
    );
    expect(confirmed.body.status).toBe("applied");
    expect(b.registry.collections.get("notes")?.collection.fields).toHaveLength(1);
  });

  it("refuses a stale plan, and lets one of two applies of the same plan through", async () => {
    const a = await bootTestServer();
    const adminA = await signInAdmin(a);
    await changeDefinition(adminA, "POST", "/api/schema/collections", notes);
    await adminA.post("/api/config/export");
    const b = await bootTestServer({ CMS_CONFIG_DIR: a.configDir });
    const adminB = await signInAdmin(b);

    const plan = (await adminB.post<Imported>("/api/config/import?dryRun=true")).body;
    // The site changes between the review and the apply.
    await changeDefinition(adminB, "POST", "/api/schema/collections", {
      ...notes,
      slug: "drafts",
      labels: { singular: "Draft", plural: "Drafts" },
    });
    const stale = await adminB.post(`/api/config/import?expectedPlanHash=${plan.planHash}`);
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe("plan_changed");
    const fresh = errorOf(stale).details as Imported;
    expect(fresh.planHash).not.toBe(plan.planHash);
    expect(fresh.ignored).toEqual([]);
    expect(b.registry.collections.get("notes")).toBeUndefined();

    const apply = () => adminB.post(`/api/config/import?expectedPlanHash=${fresh.planHash}`);
    const results = await Promise.all([apply(), apply()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(b.registry.collections.get("notes")).toBeDefined();
  });

  it("answers an invalid file with the validation error", async () => {
    const server = await bootTestServer();
    await writeConfigFolder(server.configDir, new Map([["collections/notes.json", "{ nope"]]));
    const res = await (await signInAdmin(server)).post("/api/config/import?dryRun=true");
    expect(res.status).toBe(422);
    const error = errorOf(res);
    expect(error.code).toBe("config_invalid");
    expect(error.issues).toBeUndefined();
    expect(ConfigInvalidDetailsSchema.parse(error.details).files).toEqual([
      {
        file: "collections/notes.json",
        issues: [{ path: [], message: expect.stringMatching(/^Invalid JSON/), code: "invalid" }],
      },
    ]);
  });
});

describe("boot checks of the config", () => {
  it("refuses a definition that a plugin declares and is in the config folder", async () => {
    const folder = testFolder();
    await writeConfigFolder(
      join(folder, "config"),
      new Map([["collections/posts.json", '{"formatVersion":1}\n']]),
    );
    await expect(bootTestServer({ CMS_CONFIG_DIR: join(folder, "config") })).rejects.toThrow(
      /the collection "posts" belongs to the plugin "@coreleaf\/plugin-posts" and is also in .*posts\.json/,
    );
  });

  const secrets: SettingDefinition[] = [
    { key: "smtp.password", schema: z.never(), secret: { required: true, env: "SMTP_PASSWORD" } },
    { key: "newsletter.key", schema: z.never(), secret: { required: false, env: "NEWS_KEY" } },
  ];

  it("stops on a missing required secret and warns about an optional one", async () => {
    await expect(bootTestServer({}, { settings: secrets })).rejects.toThrow(
      /Required secret settings without a usable value: "smtp.password" \(not configured\)/,
    );
    const warn = vi.fn();
    const server = await bootTestServer(
      {},
      {
        settings: [secrets[1] as SettingDefinition],
        logger: { info: vi.fn(), warn, error: vi.fn() },
      },
    );
    expect(warn).toHaveBeenCalledWith(
      'The secret setting "newsletter.key" (not configured) is not available; what uses it will fail',
    );
    const status = await server.config.status({ actor: SYSTEM_ACTOR });
    // The bundled plugins' secrets are listed too; this test is about its own.
    expect(status.secrets.filter((secret) => !secret.key.startsWith("plugin."))).toEqual([
      {
        key: "newsletter.key",
        source: null,
        env: null,
        required: false,
        locked: false,
        available: false,
        error: null,
      },
    ]);
  });
});

describe("cli config", () => {
  it("exports, reports drift with its exit code and imports with confirmation", async () => {
    const folder = testFolder();
    const env = {
      CMS_DATA_DIR: join(folder, "data"),
      CMS_DATABASE_URL: `sqlite:${join(folder, "cms.db")}`,
      CMS_AUTH_SECRET: SECRET,
      CMS_ADMIN_EMAIL: ADMIN.email,
      CMS_ADMIN_PASSWORD: ADMIN.password,
      CMS_SITE_DIR: folder,
      CMS_CONFIG_DIR: join(folder, "config"),
      CMS_UPLOADS_DIR: join(folder, "uploads"),
    };
    const none = () => Readable.from([]);
    expect(await run(["config", "status"], env, none())).toMatchObject({ exitCode: 1 });
    const exported = await run(["config", "export"], env, none());
    expect(exported.output).toMatch(/Exported 1 file\(s\)/);
    const processed = await run(["media", "process"], env, none());
    expect(processed).toEqual({ output: "No images needed processing.", exitCode: 0 });
    const clean = await run(["config", "status"], env, none());
    expect(clean).toMatchObject({ exitCode: 0 });
    expect(clean.output).toMatch(/Media storage: local/);
    expect(clean.output).toMatch(/Media processing: available/);

    // Another site's collection lands in the folder.
    await writeConfigFolder(
      env.CMS_CONFIG_DIR,
      new Map([
        ["collections/notes.json", `${JSON.stringify({ formatVersion: 1, collection: notes })}\n`],
        ["settings.json", readFileSync(join(env.CMS_CONFIG_DIR, "settings.json"), "utf8")],
      ]),
    );
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const cancelled = await run(["config", "import"], env, Readable.from(["n\n"]));
      expect(cancelled).toEqual({ output: "Cancelled; nothing changed.", exitCode: 1 });
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining("+ create collection notes"));
      const confirmed = await run(["config", "import"], env, Readable.from(["y\n"]));
      expect(confirmed.output).toMatch(/\+ create collection notes/);
      expect(confirmed.output).toMatch(/Restart running servers/);
    } finally {
      stderr.mockRestore();
    }
    const again = await run(["config", "import", "--yes"], env, none());
    expect(again.output).toMatch(/Nothing to import/);
    await expect(run(["config", "import", "--force"], env, none())).rejects.toThrow(
      /Unknown option --force/,
    );
    await expect(run(["config"], env, none())).rejects.toThrow(/Usage/);
    expect(existsSync(join(env.CMS_CONFIG_DIR, "collections/notes.json"))).toBe(true);

    // An invalid file: its problems, grouped by file, and nothing changes.
    const { files } = await readConfigFolder(env.CMS_CONFIG_DIR);
    await writeConfigFolder(
      env.CMS_CONFIG_DIR,
      new Map([...files, ["collections/broken.json", "{ nope"]]),
    );
    const invalid = await run(["config", "import", "--yes"], env, none());
    expect(invalid.exitCode).toBe(1);
    expect(invalid.output).toMatch(
      /^The config folder has invalid files; nothing changed:\n {2}collections\/broken\.json\n {4}Invalid JSON/,
    );
  });
});
