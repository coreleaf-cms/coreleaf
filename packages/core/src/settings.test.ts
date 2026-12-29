import { readSetting, sessionOf, writeSetting } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import { DEFAULT_MAP_URL_TEMPLATE, MEDIA_MIME_TYPES } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type CapabilityRegistry,
  createCapabilityRegistry,
  ForbiddenError,
  SYSTEM_ACTOR,
  userActor,
} from "./access.ts";
import { createConfigService } from "./config.ts";
import { encryptSecret, generateEncryptionKey, parseEncryptionKey } from "./encryption.ts";
import { ValidationError } from "./errors.ts";
import { DEFAULT_MAX_UPLOAD_BYTES } from "./media.ts";
import { createSchemaRegistry } from "./registry.ts";
import {
  createSettingsRegistry,
  createSettingsService,
  type SecretStatus,
  SecretUnavailableError,
  type SettingDefinition,
  type SettingsService,
} from "./settings.ts";

const system = { actor: SYSTEM_ACTOR };
const MAIL_PASS = "MAIL_PASS";
const SMTP_PASSWORD = "SMTP_PASSWORD";
const key = parseEncryptionKey(generateEncryptionKey());

const testSettings: SettingDefinition[] = [
  { key: "smtp.password", schema: z.never(), secret: { required: true, env: "SMTP_PASSWORD" } },
  { key: "shop.currency", schema: z.enum(["EUR", "USD"]), default: "EUR" },
];

function issuesOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    if (error instanceof ValidationError) return error.issues;
    throw error;
  }
  return undefined;
}

describe("the settings a package uploaded while the site runs declares (ADR 0044)", () => {
  it("replace those of the same plugin or theme, and only theirs", () => {
    const registry = createSettingsRegistry({
      definitions: [
        { key: "plugin.@acme/notes.color", schema: z.string(), default: "red" },
        { key: "plugin.@acme/other.size", schema: z.number(), default: 1 },
      ],
    });
    registry.define("@acme/notes", [
      { key: "plugin.@acme/notes.width", schema: z.number(), default: 2 },
    ]);
    expect(registry.get("plugin.@acme/notes.color")).toBeUndefined();
    expect(registry.parse("plugin.@acme/notes.width", 3)).toBe(3);
    expect(registry.get("plugin.@acme/other.size")).toBeDefined();
    expect(registry.list().map((definition) => definition.key)).toContain(
      "plugin.@acme/notes.width",
    );
    expect(() =>
      registry.define("@acme/notes", [
        { key: "plugin.@acme/other.size", schema: z.number(), default: 1 },
      ]),
    ).toThrow(/does not belong to "@acme\/notes"/);
  });
});

describe("settings set in cms.config.ts", () => {
  const registry = (locked: Record<string, unknown>) =>
    createSettingsRegistry({ definitions: testSettings, locked });

  it("are checked against the registry and locked", () => {
    const settings = registry({ siteName: "  Shop  ", "smtp.password": { $env: "MAIL_PASS" } });
    expect(settings.isLocked("siteName")).toBe(true);
    expect(settings.lockedValue("siteName")).toBe("Shop");
    expect(settings.lockedValue("smtp.password")).toEqual({ $env: "MAIL_PASS" });
    expect(settings.isLocked("shop.currency")).toBe(false);
    expect(settings.lockedValue("shop.currency")).toBeUndefined();
  });

  it("refuse unknown keys, invalid values and secrets given by value, all at once", () => {
    expect(
      issuesOf(() =>
        registry({ nope: 1, "shop.currency": "GBP", "smtp.password": "hunter2", siteName: "" }),
      ),
    ).toEqual([
      { path: ["settings", "nope"], message: 'Unknown setting "nope"' },
      {
        path: ["settings", "shop.currency"],
        message: expect.any(String),
        code: "invalid_value",
        params: { values: ["EUR", "USD"] },
      },
      {
        path: ["settings", "siteName"],
        message: expect.any(String),
        code: "too_small",
        params: { minimum: 1, origin: "string", inclusive: true },
      },
      {
        path: ["settings", "smtp.password"],
        message: expect.stringMatching(/secret, and cms\.config\.ts goes to version control/),
      },
    ]);
  });
});

describe.each(testDialects())("settings service on %s", (dialect) => {
  let test: TestDatabase;
  const env: Record<string, string> = {};

  function service(
    options: {
      locked?: Record<string, unknown>;
      encryption?: typeof key | null;
      capabilities?: CapabilityRegistry;
    } = {},
  ): SettingsService {
    return createSettingsService({
      database: test.database,
      settings: createSettingsRegistry({ definitions: testSettings, locked: options.locked }),
      env,
      encryption: options.encryption === undefined ? key : options.encryption,
      capabilities: options.capabilities,
    });
  }

  const secretOf = async (settings: SettingsService): Promise<SecretStatus | undefined> =>
    (await settings.secrets()).find((s) => s.key === "smtp.password");

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    for (const name of Object.keys(env)) delete env[name];
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("lists every setting with its value in use, and never a secret's value", async () => {
    const settings = service({ locked: { siteName: "Shop" } });
    await settings.update({ "smtp.password": "hunter2", "shop.currency": "USD" }, system);
    const views = await settings.list(system);
    expect(views).toEqual([
      { key: "defaultLocale", locked: false, value: "en", secret: null },
      { key: "enabledLocales", locked: false, value: ["en"], secret: null },
      { key: "maps.urlTemplate", locked: false, value: DEFAULT_MAP_URL_TEMPLATE, secret: null },
      {
        key: "media.allowedMimeTypes",
        locked: false,
        value: [...MEDIA_MIME_TYPES],
        secret: null,
      },
      { key: "media.maxBytes", locked: false, value: DEFAULT_MAX_UPLOAD_BYTES, secret: null },
      { key: "media.pdfDisposition", locked: false, value: "attachment", secret: null },
      { key: "reading.discourageSearchEngines", locked: false, value: false, secret: null },
      { key: "reading.frontPage", locked: false, value: "posts", secret: null },
      { key: "reading.perPage", locked: false, value: 10, secret: null },
      { key: "reading.postsPage", locked: false, value: null, secret: null },
      { key: "shop.currency", locked: false, value: "USD", secret: null },
      { key: "site.icon", locked: false, value: null, secret: null },
      { key: "site.logo", locked: false, value: null, secret: null },
      { key: "site.social", locked: false, value: [], secret: null },
      { key: "site.tagline", locked: false, value: "", secret: null },
      { key: "site.timeZone", locked: false, value: "UTC", secret: null },
      { key: "siteName", locked: true, value: "Shop", secret: null },
      {
        key: "smtp.password",
        locked: false,
        value: null,
        secret: {
          key: "smtp.password",
          source: "encrypted",
          env: null,
          required: true,
          locked: false,
          available: true,
          error: null,
        },
      },
      { key: "theme.active", locked: false, value: "@coreleaf/theme-base", secret: null },
    ]);
    expect(JSON.stringify(views)).not.toContain("hunter2");
  });

  it("stores a secret entered by value encrypted, and reads it when used", async () => {
    const settings = service();
    await settings.update({ "smtp.password": "hunter2" }, system);
    const stored = await readSetting(sessionOf(test.database), "smtp.password");
    expect(stored).toEqual({ $encrypted: expect.stringMatching(new RegExp(`^v1:${key.id}:`)) });
    expect(JSON.stringify(stored)).not.toContain("hunter2");
    await expect(settings.secret("smtp.password")).resolves.toBe("hunter2");
  });

  it("takes a reference instead, and removes a secret with null", async () => {
    const settings = service();
    env[MAIL_PASS] = "from-env";
    await settings.update({ "smtp.password": { $env: "MAIL_PASS" } }, system);
    await expect(settings.secret("smtp.password")).resolves.toBe("from-env");
    expect(await secretOf(settings)).toMatchObject({ source: "env", env: "MAIL_PASS" });
    await settings.update({ "smtp.password": null }, system);
    expect(await readSetting(sessionOf(test.database), "smtp.password")).toBeUndefined();
    await expect(settings.secret("smtp.password")).rejects.toThrow(/is not configured/);
  });

  it("refuses a secret by value without an encryption key", async () => {
    const settings = service({ encryption: null });
    await expect(settings.update({ "smtp.password": "hunter2" }, system)).rejects.toMatchObject({
      issues: [{ path: ["smtp.password"], message: expect.stringMatching(/no encryption key/) }],
    });
    await expect(
      settings.update({ "smtp.password": { $env: "MAIL_PASS" } }, system),
    ).resolves.toBeDefined();
  });

  it("refuses locked, unknown and invalid settings under their keys, and writes nothing", async () => {
    const settings = service({ locked: { siteName: "Shop" } });
    await expect(
      settings.update(
        { siteName: "Other", nope: 1, "shop.currency": "GBP", "smtp.password": 42 },
        system,
      ),
    ).rejects.toMatchObject({
      issues: [
        { path: ["nope"] },
        { path: ["shop.currency"] },
        { path: ["siteName"], message: expect.stringMatching(/set in cms\.config\.ts/) },
        { path: ["smtp.password"] },
      ],
    });
    await expect(
      settings.update({ "shop.currency": "USD", siteName: "Other" }, system),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await settings.value("shop.currency")).toBe("EUR");
  });

  it("reports an encrypted secret it cannot read as an error, never as empty", async () => {
    await service().update({ "smtp.password": "hunter2" }, system);
    const other = parseEncryptionKey(generateEncryptionKey());
    for (const [encryption, reason] of [
      [null, /there is no encryption key/],
      [other, /encrypted with another key/],
    ] as const) {
      const settings = service({ encryption });
      expect(await secretOf(settings)).toMatchObject({
        source: "encrypted",
        available: false,
        error: expect.stringMatching(reason),
      });
      await expect(settings.secret("smtp.password")).rejects.toBeInstanceOf(SecretUnavailableError);
      await expect(settings.secret("smtp.password")).rejects.toThrow(reason);
    }
  });

  it("gives a reference in cms.config.ts precedence over the stored value", async () => {
    await service().update({ "smtp.password": "hunter2" }, system);
    env[MAIL_PASS] = "from-config";
    const settings = service({ locked: { "smtp.password": { $env: "MAIL_PASS" } } });
    await expect(settings.secret("smtp.password")).resolves.toBe("from-config");
    expect(await secretOf(settings)).toMatchObject({ source: "env", locked: true });
  });

  it("stores the values cms.config.ts sets, except secrets", async () => {
    await service().update({ "smtp.password": "hunter2" }, system);
    const settings = service({
      locked: { siteName: "Shop", "smtp.password": { $env: "MAIL_PASS" } },
    });
    await settings.storeLocked();
    const session = sessionOf(test.database);
    expect(await readSetting(session, "siteName")).toBe("Shop");
    expect(await readSetting(session, "smtp.password")).toEqual({
      $encrypted: expect.any(String),
    });
  });

  it("falls back to the default for an invalid stored value", async () => {
    await writeSetting(sessionOf(test.database), "shop.currency", "GBP");
    expect(await service().value("shop.currency")).toBe("EUR");
    expect(await service().value("siteName")).toBeNull();
  });

  it("answers with success and a notice when what follows a stored change fails", async () => {
    const settings = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry({ definitions: testSettings }),
      env,
      encryption: key,
      effects: {
        "shop.currency": {
          preview: async () => ({ destructive: false, details: {} }),
          apply: async () => {},
          committed: async () => {
            throw new Error("the payment provider did not answer");
          },
        },
      },
    });
    const result = await settings.update({ "shop.currency": "USD" }, system);
    expect(result.notices).toEqual([
      "shop.currency is stored, but what follows the change failed: the payment provider did not answer",
    ]);
    expect(await settings.value("shop.currency")).toBe("USD");
  });

  it("needs settings:manage", async () => {
    const editor = { actor: userActor("0190a3c4-0000-7000-8000-000000000001", "editor") };
    const settings = service();
    await expect(settings.list(editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(settings.update({ siteName: "X" }, editor)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("lets a setting's own capability change it, and only it, without settings:manage", async () => {
    // No built-in role has theme:manage without settings:manage: give it to editors here.
    const real = createCapabilityRegistry();
    const capabilities: CapabilityRegistry = {
      ...real,
      can: (actor, capability) =>
        capability === "theme:manage" ? actor.type !== "anonymous" : real.can(actor, capability),
    };
    const editor = { actor: userActor("0190a3c4-0000-7000-8000-000000000001", "editor") };
    const settings = service({ capabilities });
    const { notices } = await settings.update({ "theme.active": "@acme/theme-dusk" }, editor);
    expect(notices).toEqual([]);
    expect(await settings.value("theme.active")).toBe("@acme/theme-dusk");
    await expect(settings.update({ siteName: "X" }, editor)).rejects.toBeInstanceOf(ForbiddenError);
    // All or nothing: one key it may not change refuses the whole change.
    await expect(
      settings.update({ "theme.active": "@acme/theme-dawn", siteName: "X" }, editor),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await settings.value("theme.active")).toBe("@acme/theme-dusk");
    await expect(settings.list(editor)).rejects.toBeInstanceOf(ForbiddenError);
  });

  describe("and the config files", () => {
    async function configOf(settings: SettingsService) {
      const registry = await createSchemaRegistry({
        database: test.database,
        logger: { info: () => {}, warn: () => {} },
      });
      return createConfigService({
        database: test.database,
        registry,
        settings: settings.registry,
        env,
        encryption: key,
      });
    }

    it("export an encrypted secret as a reference, with a notice", async () => {
      const settings = service();
      await settings.update({ "smtp.password": "hunter2" }, system);
      const snapshot = await (await configOf(settings)).snapshot(system);
      const file = snapshot.files.get("settings.json") ?? "";
      expect(JSON.parse(file).settings["smtp.password"]).toEqual({ $env: "SMTP_PASSWORD" });
      expect(file).not.toContain("$encrypted");
      expect(snapshot.notices).toContainEqual(
        expect.stringContaining('"smtp.password" is stored encrypted'),
      );
    });

    it("keep an encrypted secret when its reference is imported without the variable", async () => {
      const settings = service();
      await settings.update({ "smtp.password": "hunter2" }, system);
      const config = await configOf(settings);
      const files = (await config.snapshot(system)).files;
      const result = await config.import(files, system);
      expect(result.settings.map((change) => change.key)).not.toContain("smtp.password");
      expect(result.notices).toContainEqual(
        expect.stringContaining('"smtp.password" keeps its encrypted value'),
      );
      await expect(settings.secret("smtp.password")).resolves.toBe("hunter2");

      env[SMTP_PASSWORD] = "from-env";
      const replaced = await config.import(files, system);
      expect(replaced.settings).toEqual([
        { key: "smtp.password", from: { $encrypted: true }, to: { $env: "SMTP_PASSWORD" } },
      ]);
      await expect(settings.secret("smtp.password")).resolves.toBe("from-env");
    });

    it("report an unreadable secret in the status", async () => {
      await service().update({ "smtp.password": "hunter2" }, system);
      const settings = service({ encryption: parseEncryptionKey(generateEncryptionKey()) });
      const registry = await createSchemaRegistry({
        database: test.database,
        logger: { info: () => {}, warn: () => {} },
      });
      const config = createConfigService({
        database: test.database,
        registry,
        settings: settings.registry,
        env,
        encryption: null,
      });
      expect((await config.status(system)).secrets).toContainEqual(
        expect.objectContaining({ key: "smtp.password", error: expect.any(String) }),
      );
    });
  });

  it("binds an encrypted value to its setting", async () => {
    const copied = encryptSecret(key, "other.secret", "hunter2");
    await writeSetting(sessionOf(test.database), "smtp.password", copied);
    expect(await secretOf(service())).toMatchObject({
      available: false,
      error: expect.stringMatching(/damaged or belongs to another setting/),
    });
  });
});
