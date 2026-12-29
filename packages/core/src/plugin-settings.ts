import type { PluginSettings } from "@coreleaf/plugin-kit";
import {
  type PluginSetting,
  pluginOfSettingKey,
  pluginSettingDefault,
  pluginSettingKey,
  pluginSettingValueSchema,
} from "@coreleaf/schema";
import type { PluginManifest } from "@coreleaf/schema/manifests";
import { z } from "zod";
import { SYSTEM_ACTOR } from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import type { DiscoveredPlugin } from "./plugin-discovery.ts";
import type { SettingDefinition, SettingsService } from "./settings.ts";

/**
 * The settings and secrets every plugin found declares in its `plugin.json`
 * (ADR 0039), as settings of the site: `plugin.<name>.<setting>`. They are
 * registered whether the plugin is installed, active or not, so the admin
 * shows them, `cms.config.ts` locks them and the export carries them
 * without running its code. A secret never stops the boot.
 */
export function pluginSettingDefinitions(
  discovered: readonly DiscoveredPlugin[],
): SettingDefinition[] {
  return discovered.flatMap((plugin) =>
    plugin.problem === null && plugin.name !== null && plugin.manifest !== null
      ? manifestSettings(plugin.name, plugin.manifest)
      : [],
  );
}

function manifestSettings(name: string, manifest: PluginManifest): SettingDefinition[] {
  return [
    ...manifest.settings.map((setting) => ({
      key: pluginSettingKey(name, setting.name),
      schema: pluginSettingValueSchema(setting),
      default: pluginSettingDefault(setting),
    })),
    ...manifest.secrets.map((secret) => ({
      key: pluginSettingKey(name, secret.name),
      schema: z.never(),
      secret: { required: false, env: secret.env },
    })),
  ];
}

/** Whether a key is a plugin's setting, by its shape. */
export const isPluginSettingKey = (key: string): boolean => pluginOfSettingKey(key) !== null;

export interface PluginSettingsOptions {
  plugin: string;
  manifest: PluginManifest;
  settings: SettingsService;
  changes?: ChangeEvents | undefined;
}

/** What a running plugin's context holds of its settings: they and a way to stop following them. */
export interface PluginSettingsHandle {
  readonly settings: PluginSettings;
  /** Stops following changes; called when the plugin stops. */
  close(): void;
}

/**
 * A plugin's view of its own settings (ADR 0039): their values read
 * synchronously from a snapshot the core refreshes when they change, its
 * own writes checked as the admin's, and its secrets read when used.
 * Another plugin's keys and the core's are out of reach by construction.
 */
export async function createPluginSettings(
  options: PluginSettingsOptions,
): Promise<PluginSettingsHandle> {
  const { plugin, manifest, settings } = options;
  const declared = new Map<string, PluginSetting>(
    manifest.settings.map((setting) => [setting.name, setting]),
  );
  const secrets = new Set(manifest.secrets.map((secret) => secret.name));
  const values = new Map<string, unknown>();

  const refresh = async (names: Iterable<string>) => {
    for (const name of names) {
      values.set(name, await settings.value(pluginSettingKey(plugin, name)));
    }
  };
  await refresh(declared.keys());

  const close =
    options.changes?.listen((event, payload) => {
      if (event !== "settings:changed") return;
      const names = (payload as { keys: readonly string[] }).keys.flatMap((key) => {
        const owner = pluginOfSettingKey(key);
        return owner?.plugin === plugin && declared.has(owner.name) ? [owner.name] : [];
      });
      if (names.length > 0) void refresh(names).catch(() => {});
    }) ?? (() => {});

  const known = (name: string, kind: "setting" | "secret"): string => {
    const has = kind === "setting" ? declared.has(name) : secrets.has(name);
    if (!has) {
      throw new Error(`The plugin "${plugin}" declares no ${kind} "${name}" in its plugin.json`);
    }
    return pluginSettingKey(plugin, name);
  };

  return {
    settings: {
      get(name) {
        known(name, "setting");
        return values.get(name) ?? null;
      },
      async set(changes) {
        const keyed = Object.fromEntries(
          Object.entries(changes).map(([name, value]) => [known(name, "setting"), value]),
        );
        await settings.update(keyed, { actor: SYSTEM_ACTOR });
        await refresh(Object.keys(changes));
      },
      secret: (name) => settings.secret(known(name, "secret")),
      async secretStatus(name) {
        const key = known(name, "secret");
        const status = (await settings.secrets()).find((secret) => secret.key === key);
        return { source: status?.source ?? null, available: status?.available ?? false };
      },
      async setSecret(name, value) {
        const key = known(name, "secret");
        if (typeof value !== "string" || value === "") {
          throw new Error(`The secret "${name}" takes a text value`);
        }
        await settings.update({ [key]: value }, { actor: SYSTEM_ACTOR });
      },
    },
    close: () => void close(),
  };
}
