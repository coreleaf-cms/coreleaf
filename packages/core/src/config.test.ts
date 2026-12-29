import { sessionOf, writeSetting } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import { type CollectionInput, DEFAULT_MAP_URL_TEMPLATE, MEDIA_MIME_TYPES } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ForbiddenError, SYSTEM_ACTOR, userActor } from "./access.ts";
import { CONFIG_SYNC_SETTING, type ConfigService, createConfigService } from "./config.ts";
import { createEntriesService } from "./entries.ts";
import { DEFAULT_MAX_UPLOAD_BYTES } from "./media.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import {
  createSettingsRegistry,
  readSecret,
  SecretUnavailableError,
  SecretValueError,
  type SettingDefinition,
} from "./settings.ts";

const system = { actor: SYSTEM_ACTOR };
const SMTP_VARIABLE = "SMTP_PASSWORD";
const NOW = "2026-12-04T12:00:00.000Z";

const fromCode: CollectionInput = {
  slug: "events",
  labels: { singular: "Event", plural: "Events" },
  fields: [{ name: "title", label: "Title", type: "text" }],
};
const notes: CollectionInput = {
  slug: "notes",
  labels: { singular: "Note", plural: "Notes" },
  fields: [{ name: "title", label: "Title", type: "text" }],
};

/** Settings that exist only in these tests: a secret of each kind and a plain one. */
const testSettings: SettingDefinition[] = [
  {
    key: "newsletter.apiKey",
    schema: z.never(),
    secret: { required: false, env: "NEWSLETTER_KEY" },
  },
  { key: "smtp.password", schema: z.never(), secret: { required: true, env: "SMTP_PASSWORD" } },
  { key: "siteTitle", schema: z.string().min(1), default: "My site" },
];

describe.each(testDialects())("config export on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let config: ConfigService;
  const env: Record<string, string> = {};

  async function boot(locked: Record<string, unknown> = {}) {
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [fromCode],
      logger: { info: () => {}, warn: () => {} },
    });
    const settings = createSettingsRegistry({ definitions: testSettings, locked });
    config = createConfigService({
      database: test.database,
      registry,
      settings,
      env,
      now: () => new Date(NOW),
    });
    return settings;
  }

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    for (const key of Object.keys(env)) delete env[key];
    await boot();
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("exports runtime definitions and settings, not code definitions or content", async () => {
    await registry.collections.create(notes, system);
    await registry.taxonomies.create(
      { slug: "genres", labels: { singular: "Genre", plural: "Genres" } },
      system,
    );
    const entries = createEntriesService({ database: test.database, registry });
    await entries.create("notes", { values: { title: "A private note" } }, system);

    const { files, notices } = await config.snapshot(system);
    expect([...files.keys()]).toEqual([
      "collections/notes.json",
      "settings.json",
      "taxonomies/genres.json",
    ]);
    for (const text of files.values()) expect(text).not.toContain("A private note");

    const note = JSON.parse(files.get("collections/notes.json") ?? "");
    expect(Object.keys(note)).toEqual(["formatVersion", "collection"]);
    expect(Object.keys(note.collection).slice(0, 3)).toEqual(["slug", "labels", "fields"]);
    // Defaults are written explicitly.
    expect(note.collection.supports).toBeDefined();

    expect(JSON.parse(files.get("settings.json") ?? "")).toEqual({
      formatVersion: 1,
      settings: {
        defaultLocale: "en",
        enabledLocales: ["en"],
        "maps.urlTemplate": DEFAULT_MAP_URL_TEMPLATE,
        "media.allowedMimeTypes": [...MEDIA_MIME_TYPES],
        "media.maxBytes": DEFAULT_MAX_UPLOAD_BYTES,
        "media.pdfDisposition": "attachment",
        "newsletter.apiKey": { $env: "NEWSLETTER_KEY" },
        "reading.discourageSearchEngines": false,
        "reading.frontPage": "posts",
        "reading.perPage": 10,
        "reading.postsPage": null,
        "site.icon": null,
        "site.logo": null,
        "site.social": [],
        "site.tagline": "",
        "site.timeZone": "UTC",
        siteTitle: "My site",
        "smtp.password": { $env: "SMTP_PASSWORD" },
        "theme.active": "@coreleaf/theme-base",
      },
    });
    expect(notices).toEqual([
      expect.stringContaining('"newsletter.apiKey" has no variable yet'),
      expect.stringContaining('"smtp.password" has no variable yet'),
    ]);
  });

  it("gives the same bytes and hash twice", async () => {
    await registry.collections.create(notes, system);
    const first = await config.snapshot(system);
    const second = await config.snapshot(system);
    expect([...second.files]).toEqual([...first.files]);
    expect(second.hash).toBe(first.hash);
    for (const text of first.files.values()) {
      expect(text.endsWith("\n")).toBe(true);
      expect(text).not.toContain("\r");
    }
  });

  it("exports stored settings and secret references, and skips locked settings", async () => {
    const session = sessionOf(test.database);
    await writeSetting(session, "siteTitle", "Coffee shop");
    await writeSetting(session, "smtp.password", { $env: "MAIL_PASS" });
    await writeSetting(session, "defaultLocale", "not a locale!");
    await boot({ siteTitle: "Locked" });
    const { files, notices } = await config.snapshot(system);
    const { settings } = JSON.parse(files.get("settings.json") ?? "");
    expect(settings.siteTitle).toBeUndefined();
    expect(settings["smtp.password"]).toEqual({ $env: "MAIL_PASS" });
    expect(settings.defaultLocale).toBe("en");
    expect(notices).toContainEqual(expect.stringContaining('"defaultLocale" is invalid'));
  });

  it("records the export and reports drift", async () => {
    const before = await config.status(system);
    expect(before.lastSync).toBeNull();
    expect(before.drift).toBe(true);

    let written: ReadonlyMap<string, string> | undefined;
    const exported = await config.export(async (files) => {
      written = files;
    }, system);
    expect(written).toBe(exported.files);
    const synced = await config.status(system);
    expect(synced).toMatchObject({
      lastSync: { action: "export", hash: exported.hash, at: NOW },
      currentHash: exported.hash,
      drift: false,
    });

    await registry.collections.create(notes, system);
    expect((await config.status(system)).drift).toBe(true);
  });

  it("does not record an export whose files could not be written", async () => {
    await expect(
      config.export(async () => {
        throw new Error("disk full");
      }, system),
    ).rejects.toThrow("disk full");
    const { readSetting } = await import("@coreleaf/db");
    expect(await readSetting(sessionOf(test.database), CONFIG_SYNC_SETTING)).toBeUndefined();
  });

  it("reports secrets and reads them from the environment when used", async () => {
    const session = sessionOf(test.database);
    await writeSetting(session, "smtp.password", { $env: "SMTP_PASSWORD" });
    env[SMTP_VARIABLE] = "s3cret";
    const settings = await boot();
    expect((await config.status(system)).secrets).toEqual([
      {
        key: "newsletter.apiKey",
        source: null,
        env: null,
        required: false,
        locked: false,
        available: false,
        error: null,
      },
      {
        key: "smtp.password",
        source: "env",
        env: "SMTP_PASSWORD",
        required: true,
        locked: false,
        available: true,
        error: null,
      },
    ]);
    await expect(readSecret(session, settings, "smtp.password", { env })).resolves.toBe("s3cret");
    await expect(
      readSecret(session, settings, "newsletter.apiKey", { env }),
    ).rejects.toBeInstanceOf(SecretUnavailableError);
    delete env[SMTP_VARIABLE];
    await expect(readSecret(session, settings, "smtp.password", { env })).rejects.toThrow(
      "needs the environment variable SMTP_PASSWORD",
    );
  });

  it("needs config:manage", async () => {
    const editor = { actor: userActor("0190a3c4-0000-7000-8000-000000000001", "editor") };
    await expect(config.snapshot(editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(config.status(editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(config.export(async () => {}, editor)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("settings registry", () => {
  it("checks values, and takes secrets only as references", () => {
    const settings = createSettingsRegistry({ definitions: testSettings });
    expect(settings.list().map((s) => s.key)).toEqual([
      "defaultLocale",
      "enabledLocales",
      "maps.urlTemplate",
      "media.allowedMimeTypes",
      "media.maxBytes",
      "media.pdfDisposition",
      "newsletter.apiKey",
      "reading.discourageSearchEngines",
      "reading.frontPage",
      "reading.perPage",
      "reading.postsPage",
      "site.icon",
      "site.logo",
      "site.social",
      "site.tagline",
      "site.timeZone",
      "siteName",
      "siteTitle",
      "smtp.password",
      "theme.active",
    ]);
    expect(settings.parse("siteTitle", "Shop")).toBe("Shop");
    expect(() => settings.parse("siteTitle", "")).toThrow(/siteTitle/);
    expect(() => settings.parse("nope", 1)).toThrow('Unknown setting "nope"');
    expect(() => settings.parse("smtp.password", "hunter2")).toThrow(SecretValueError);
    expect(settings.parse("smtp.password", { $env: "SMTP" })).toEqual({ $env: "SMTP" });
    expect(() => settings.parse("defaultLocale", "EN")).toThrow();
  });

  it("refuses bad definitions", () => {
    const twice = [testSettings[2], testSettings[2]] as SettingDefinition[];
    expect(() => createSettingsRegistry({ definitions: twice })).toThrow("defined twice");
    expect(() =>
      createSettingsRegistry({ definitions: [{ key: "Bad key", schema: z.string() }] }),
    ).toThrow("Invalid setting key");
    expect(() =>
      createSettingsRegistry({
        definitions: [{ key: "x", schema: z.never(), secret: { required: true, env: "lower" } }],
      }),
    ).toThrow("invalid variable name");
  });
});
