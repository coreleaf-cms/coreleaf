import { describe, expect, it } from "vitest";
import * as barrel from "./index.ts";
import { type PluginManifestInput, PluginManifestSchema } from "./manifest.ts";
import {
  PluginSettingSchema,
  pluginOfSettingKey,
  pluginSettingDefault,
  pluginSettingKey,
  pluginSettingValueSchema,
} from "./plugin-settings.ts";

const plugin = {
  name: "@acme/forms",
  version: "1.0.0",
  engines: { cms: "^0.1.0" },
  entry: "./dist/index.js",
  label: { label: "Forms" },
  permissions: { settings: true },
} satisfies PluginManifestInput;

const issuesOf = (input: unknown) =>
  PluginManifestSchema.safeParse(input).error?.issues.map(({ path, message }) => ({
    path,
    message,
  }));

describe("a plugin's settings and secrets in plugin.json (ADR 0039)", () => {
  it("takes settings in the field vocabulary, secrets with their variable, and labels' translations", () => {
    const parsed = PluginManifestSchema.parse({
      ...plugin,
      settings: [
        { name: "endpoint", label: "Endpoint", type: "url", default: "https://example.com" },
        { name: "retries", label: "Retries", type: "number", integer: true, required: true },
        {
          name: "mode",
          label: "Mode",
          type: "select",
          options: [
            { value: "live", label: "Live" },
            { value: "test", label: "Test" },
          ],
        },
        { name: "notify", label: "Notify", type: "boolean" },
      ],
      secrets: [{ name: "apiKey", label: "API key", env: "ACME_FORMS_KEY" }],
      settingLabels: { endpoint: { es: "Dirección" }, apiKey: { es: "Clave" } },
    });
    expect(parsed.settings.map((setting) => setting.name)).toEqual([
      "endpoint",
      "retries",
      "mode",
      "notify",
    ]);
    // `generated` is false unless the plugin says it makes the secret (ADR 0039, ADR 0060).
    expect(parsed.secrets).toEqual([
      { name: "apiKey", label: "API key", env: "ACME_FORMS_KEY", generated: false },
    ]);
    expect(
      PluginManifestSchema.parse({
        ...plugin,
        permissions: { settings: true },
        secrets: [{ name: "token", label: "Token", env: "ACME_TOKEN", generated: true }],
      }).secrets[0]?.generated,
    ).toBe(true);
    expect(PluginManifestSchema.parse(plugin)).toMatchObject({
      settings: [],
      secrets: [],
      settingLabels: {},
      settingDescriptions: {},
    });
  });

  it("translates descriptions, longer than labels, by canonical locale", () => {
    const long = "Una descripción larga. ".repeat(10).trim();
    const parsed = PluginManifestSchema.parse({
      ...plugin,
      settings: [{ name: "endpoint", label: "Endpoint", type: "url", description: "Where." }],
      secrets: [{ name: "apiKey", label: "API key", env: "KEY", description: "The key." }],
      settingDescriptions: { endpoint: { "ES-mx": long }, apiKey: { es: "La clave." } },
    });
    expect(parsed.settingDescriptions).toEqual({
      endpoint: { "es-MX": long },
      apiKey: { es: "La clave." },
    });
    expect(
      PluginManifestSchema.safeParse({
        ...plugin,
        settings: [{ name: "endpoint", label: "Endpoint", type: "url", description: "Where." }],
        settingDescriptions: { endpoint: { es: "x".repeat(1001) } },
      }).success,
    ).toBe(false);
  });

  it.each([
    [
      "needs the settings permission",
      { ...plugin, permissions: {}, secrets: [{ name: "apiKey", label: "Key", env: "KEY" }] },
      ["permissions", "settings"],
      "A plugin that declares settings or secrets needs the settings permission",
    ],
    [
      "refuses a name used twice among settings and secrets",
      {
        ...plugin,
        settings: [{ name: "apiKey", label: "Key", type: "text" }],
        secrets: [{ name: "apiKey", label: "Key", env: "KEY" }],
      },
      ["secrets", 0, "name"],
      '"apiKey" is listed twice among settings and secrets',
    ],
    [
      "refuses labels for what it does not declare",
      { ...plugin, settingLabels: { nope: { es: "No" } } },
      ["settingLabels", "nope"],
      'No setting or secret "nope"',
    ],
    [
      "refuses a description's translation for what it does not declare",
      { ...plugin, settingDescriptions: { nope: { es: "No" } } },
      ["settingDescriptions", "nope"],
      'No setting or secret "nope"',
    ],
    [
      "refuses a description's translation for a setting without a description",
      {
        ...plugin,
        settings: [{ name: "key", label: "Key", type: "text" }],
        settingDescriptions: { key: { es: "Clave" } },
      },
      ["settingDescriptions", "key"],
      '"key" has no description to translate',
    ],
    [
      "refuses a name that is not camelCase",
      { ...plugin, settings: [{ name: "api_key", label: "Key", type: "text" }] },
      ["settings", 0, "name"],
      "Use camelCase, e.g. apiKey",
    ],
    [
      "refuses options of a collection's field",
      { ...plugin, settings: [{ name: "key", label: "Key", type: "text", filterable: true }] },
      ["settings", 0, "filterable"],
      "A setting has no filterable",
    ],
    [
      "refuses a field type settings do not take",
      { ...plugin, settings: [{ name: "body", label: "Body", type: "richText" }] },
      ["settings", 0, "type"],
      undefined,
    ],
    [
      "refuses a secret's variable that is not an environment variable's name",
      { ...plugin, secrets: [{ name: "apiKey", label: "Key", env: "api-key" }] },
      ["secrets", 0, "env"],
      undefined,
    ],
  ])("%s", (_name, input, path, message) => {
    const issues = issuesOf(input) ?? [];
    expect(issues.map((issue) => issue.path)).toContainEqual(path);
    if (message !== undefined) expect(issues).toContainEqual({ path, message });
  });

  it("keys them by plugin and reads the plugin back, package names with dots and scopes included", () => {
    expect(pluginSettingKey("@acme/forms", "apiKey")).toBe("plugin.@acme/forms.apiKey");
    expect(pluginOfSettingKey("plugin.@acme/forms.apiKey")).toEqual({
      plugin: "@acme/forms",
      name: "apiKey",
    });
    expect(pluginOfSettingKey("plugin.acme.forms.apiKey")).toEqual({
      plugin: "acme.forms",
      name: "apiKey",
    });
    for (const key of [
      "siteName",
      "plugin.",
      "plugin.forms",
      "plugin.Forms.key",
      "plugin.forms.Key",
    ]) {
      expect(pluginOfSettingKey(key)).toBeNull();
    }
  });

  it("checks values with the field's rules: null unless required, the default when unset", () => {
    const retries = PluginSettingSchema.parse({
      name: "retries",
      label: "Retries",
      type: "number",
      integer: true,
      min: 0,
    });
    const schema = pluginSettingValueSchema(retries);
    expect(schema.safeParse(3).success).toBe(true);
    expect(schema.safeParse(null).success).toBe(true);
    expect(schema.safeParse(2.5).success).toBe(false);
    expect(schema.safeParse(-1).success).toBe(false);
    const required = pluginSettingValueSchema({ ...retries, required: true });
    expect(required.safeParse(null).success).toBe(false);
    expect(pluginSettingDefault(retries)).toBeNull();
    expect(
      pluginSettingDefault(
        PluginSettingSchema.parse({ name: "mode", label: "Mode", type: "text", default: "live" }),
      ),
    ).toBe("live");
  });

  it("is exported from the package", () => {
    expect(barrel.pluginSettingKey).toBe(pluginSettingKey);
    expect(barrel.PluginSettingSchema).toBe(PluginSettingSchema);
  });
});
