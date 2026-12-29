// A theme's settings (ADR 0058): one site setting per declared setting,
// `theme.settings.<theme>.<name>`, changed with `theme:manage`, exported and
// imported with the site's configuration. Each theme keeps its values when
// another is active; a value its new version no longer accepts is ignored
// and its default used, as a token's override is (ADR 0030).
import {
  type ThemeSetting,
  themeSettingDefault,
  themeSettingKey,
  themeSettingValueSchema,
} from "@coreleaf/schema";
import type { ThemeManifest } from "@coreleaf/schema/manifests";
import type { SettingDefinition } from "./settings.ts";
import type { DiscoveredTheme } from "./theme-discovery.ts";

function definitionsOf(theme: string, settings: readonly ThemeSetting[]): SettingDefinition[] {
  return settings.map((setting) => ({
    key: themeSettingKey(theme, setting.name),
    schema: themeSettingValueSchema(setting),
    default: themeSettingDefault(setting),
    capability: "theme:manage",
    ...(setting.type === "media" && { media: true as const }),
  }));
}

/** The settings of every usable theme, by its package name. */
export function themeSettingDefinitions(
  discovered: readonly DiscoveredTheme[],
): SettingDefinition[] {
  return discovered.flatMap((theme) =>
    theme.problem === null && theme.name !== null && theme.manifest !== null
      ? definitionsOf(theme.name, theme.manifest.settings)
      : [],
  );
}

/**
 * The values a template reads as `settings`, by name: each setting's value in
 * use, from `value` (the settings service's). An image setting's value is its
 * media item's id; the render resolves it.
 */
export async function themeSettingValues(
  theme: string,
  manifest: Pick<ThemeManifest, "settings">,
  value: (key: string) => Promise<unknown>,
): Promise<Record<string, unknown>> {
  const values: Record<string, unknown> = {};
  for (const setting of manifest.settings) {
    values[setting.name] = await value(themeSettingKey(theme, setting.name));
  }
  return values;
}
