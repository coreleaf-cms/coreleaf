import { CSP_DIRECTIVES, type CspDirective, cspSource, pluginSettingKey } from "@coreleaf/schema";
import type { PluginManifest } from "@coreleaf/schema/manifests";
import { ValidationError } from "./errors.ts";
import type { SettingEffect } from "./settings.ts";

/** One origin a block's pages need (ADR 0049): its directive, from a setting's value. */
export interface BlockCspSource {
  /** The block's type, `<namespace>/<block>`. */
  readonly block: string;
  readonly directive: CspDirective;
  /** The setting's key, `plugin.<name>.<setting>`. */
  readonly setting: string;
}

/** What a plugin's blocks declare in `csp`, with full block types and setting keys. */
export function blockCspSources(name: string, manifest: PluginManifest): BlockCspSource[] {
  if (manifest.namespace === undefined) return [];
  const namespace = manifest.namespace;
  return Object.entries(manifest.blocks).flatMap(([block, declared]) =>
    CSP_DIRECTIVES.flatMap((directive) =>
      (declared.csp?.[directive] ?? []).map((setting) => ({
        block: `${namespace}/${block}`,
        directive,
        setting: pluginSettingKey(name, setting),
      })),
    ),
  );
}

/** The keys of the settings any of these plugins' blocks take origins from. */
export function cspSettingKeys(
  plugins: Iterable<{ readonly name: string | null; readonly manifest: PluginManifest | null }>,
): Set<string> {
  const keys = new Set<string>();
  for (const plugin of plugins) {
    if (plugin.name === null || plugin.manifest === null) continue;
    for (const source of blockCspSources(plugin.name, plugin.manifest)) keys.add(source.setting);
  }
  return keys;
}

/**
 * The effect of a setting a block takes origins from (ADR 0049): its value is
 * refused unless it is an `https:` address on a plain host (`cspSource`).
 * `undefined` for any other key. It changes nothing else: the page cache
 * empties on any plugin setting.
 */
export function cspSettingEffect(
  bound: (key: string) => boolean,
  key: string,
): SettingEffect | undefined {
  if (!bound(key)) return undefined;
  const check = (value: unknown): void => {
    const source = cspSource(value);
    if (!source.ok) throw ValidationError.at([key], source.message, "invalid_csp_source");
  };
  return {
    async preview(value) {
      check(value);
      return null;
    },
    async apply(value) {
      check(value);
    },
  };
}

/**
 * The keys of the settings these plugins' `http:fetch` takes its host from
 * (ADR 0034): `{ hosts: { setting } }`.
 */
export function fetchHostSettingKeys(
  plugins: Iterable<{ readonly name: string | null; readonly manifest: PluginManifest | null }>,
): Set<string> {
  const keys = new Set<string>();
  for (const plugin of plugins) {
    if (plugin.name === null || plugin.manifest === null) continue;
    const hosts = plugin.manifest.permissions["http:fetch"]?.hosts;
    if (hosts !== undefined && !Array.isArray(hosts)) {
      keys.add(pluginSettingKey(plugin.name, (hosts as { setting: string }).setting));
    }
  }
  return keys;
}

/**
 * The effect of a setting `http:fetch` takes its host from (ADR 0034): its
 * value is refused unless it is empty or an `https:` address on a plain host
 * (`cspSource`), since what it receives may be personal data. `undefined` for
 * any other key.
 */
export function fetchHostSettingEffect(
  bound: (key: string) => boolean,
  key: string,
): SettingEffect | undefined {
  if (!bound(key)) return undefined;
  const check = (value: unknown): void => {
    const source = cspSource(value);
    if (!source.ok) throw ValidationError.at([key], source.message, "invalid_fetch_address");
  };
  return {
    async preview(value) {
      check(value);
      return null;
    },
    async apply(value) {
      check(value);
    },
  };
}
