import { PluginManifestSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";
import {
  blockCspSources,
  cspSettingEffect,
  cspSettingKeys,
  fetchHostSettingEffect,
  fetchHostSettingKeys,
} from "./csp-settings.ts";
import { ValidationError } from "./errors.ts";

const manifest = PluginManifestSchema.parse({
  name: "@acme/maps",
  version: "1.0.0",
  engines: { cms: ">=0.1.0" },
  entry: "./dist/index.js",
  label: { label: "Maps" },
  namespace: "acme-maps",
  permissions: {
    settings: true,
    "render:csp": { "img-src": ["tileUrl"], "connect-src": ["apiUrl"] },
  },
  settings: [
    { name: "tileUrl", label: "Tiles", type: "text", default: "" },
    { name: "apiUrl", label: "API", type: "url" },
  ],
  blocks: {
    map: { label: { label: "Map" }, csp: { "img-src": ["tileUrl"] } },
    route: { label: { label: "Route" }, csp: { "connect-src": ["apiUrl"] } },
    note: { label: { label: "Note" } },
  },
});

describe("a plugin's block origins (ADR 0049)", () => {
  it("lists them with the blocks' full types and the settings' keys", () => {
    expect(blockCspSources("@acme/maps", manifest)).toEqual([
      { block: "acme-maps/map", directive: "img-src", setting: "plugin.@acme/maps.tileUrl" },
      { block: "acme-maps/route", directive: "connect-src", setting: "plugin.@acme/maps.apiUrl" },
    ]);
    expect(
      cspSettingKeys([
        { name: "@acme/maps", manifest },
        { name: null, manifest: null },
      ]),
    ).toEqual(new Set(["plugin.@acme/maps.tileUrl", "plugin.@acme/maps.apiUrl"]));
  });

  it("checks a bound setting's value, and leaves other keys alone", async () => {
    const keys = cspSettingKeys([{ name: "@acme/maps", manifest }]);
    const bound = (key: string) => keys.has(key);
    expect(cspSettingEffect(bound, "plugin.@acme/maps.other")).toBeUndefined();
    const effect = cspSettingEffect(bound, "plugin.@acme/maps.tileUrl");
    expect(effect).toBeDefined();
    await expect(effect?.preview("https://tile.example.org/{z}/{x}/{y}.png")).resolves.toBeNull();
    await expect(effect?.preview("")).resolves.toBeNull();
    const refused = effect?.apply("https://{s}.tile.example.org/{z}/{x}/{y}.png", {
      confirm: false,
      lockHeld: false,
    });
    await expect(refused).rejects.toBeInstanceOf(ValidationError);
    await expect(refused).rejects.toMatchObject({
      issues: [{ path: ["plugin.@acme/maps.tileUrl"], code: "invalid_csp_source" }],
    });
  });
});

describe("the setting an http:fetch takes its host from (ADR 0034)", () => {
  const forms = PluginManifestSchema.parse({
    name: "@acme/forms",
    version: "1.0.0",
    engines: { cms: ">=0.1.0" },
    entry: "./dist/index.js",
    label: { label: "Forms" },
    permissions: { settings: true, "http:fetch": { hosts: { setting: "webhookUrl" } } },
    settings: [{ name: "webhookUrl", label: "Webhook", type: "url" }],
  });

  it("is found by key, and takes only an https: address on a plain host, or nothing", async () => {
    const keys = fetchHostSettingKeys([
      { name: "@acme/forms", manifest: forms },
      { name: "@acme/maps", manifest },
    ]);
    expect(keys).toEqual(new Set(["plugin.@acme/forms.webhookUrl"]));
    const bound = (key: string) => keys.has(key);
    expect(fetchHostSettingEffect(bound, "plugin.@acme/maps.tileUrl")).toBeUndefined();
    const effect = fetchHostSettingEffect(bound, "plugin.@acme/forms.webhookUrl");
    await expect(effect?.preview("https://hooks.example.com/forms?k=1")).resolves.toBeNull();
    await expect(effect?.preview("")).resolves.toBeNull();
    for (const value of [
      "http://hooks.example.com/forms",
      "https://127.0.0.1/hook",
      "https://localhost/hook",
      "https://[::1]/hook",
      "https://hooks.example.com:8443/hook",
    ]) {
      await expect(effect?.preview(value)).rejects.toMatchObject({
        issues: [{ path: ["plugin.@acme/forms.webhookUrl"], code: "invalid_fetch_address" }],
      });
    }
  });
});
