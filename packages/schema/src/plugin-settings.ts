// A plugin's settings and secrets (ADR 0039, amended in phase 4 step 3c):
// declared in `plugin.json` with the field vocabulary, so the server checks,
// stores, locks and exports them, and the admin builds their form, without
// running the plugin's code, also while it is inactive, failed or in safe mode.
import { z } from "zod";
import {
  BooleanFieldSchema,
  type DocumentRules,
  EmailFieldSchema,
  fieldValueSchema,
  NumberFieldSchema,
  SelectFieldSchema,
  TextFieldSchema,
  UrlFieldSchema,
} from "./collection.ts";
import { EnvNameSchema } from "./config-files.ts";
import { DocumentSchema } from "./document.ts";
import {
  DescriptionTranslationsSchema,
  PackageNameSchema,
  ThemeLabelTranslationsSchema,
} from "./theme.ts";

/** A setting's or secret's name: camelCase, one segment of a setting key. */
export const PluginSettingNameSchema = z
  .string()
  .max(40)
  .regex(/^[a-z][A-Za-z0-9]*$/, "Use camelCase, e.g. apiKey");

/** Options that mean something only in a collection's table, form or public site. */
function noCollectionOptions(
  field: { filterable?: unknown; renamedFrom?: unknown; admin?: unknown; public?: unknown },
  ctx: z.core.$RefinementCtx<unknown>,
): void {
  for (const key of ["filterable", "renamedFrom", "public"] as const) {
    if (field[key] !== undefined) {
      ctx.addIssue({ code: "custom", path: [key], message: `A setting has no ${key}` });
    }
  }
  if ((field.admin as { placement?: unknown } | undefined)?.placement !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["admin", "placement"],
      message: "admin.placement only applies to a collection's fields",
    });
  }
}

/** A setting: `text`, `url`, `email`, `number`, `boolean` or `select`, with an optional default. */
export const PluginSettingSchema = z
  .discriminatedUnion("type", [
    TextFieldSchema,
    UrlFieldSchema,
    EmailFieldSchema,
    NumberFieldSchema,
    BooleanFieldSchema,
    SelectFieldSchema,
  ])
  .superRefine((field, ctx) => {
    noCollectionOptions(field, ctx);
    for (const issue of PluginSettingNameSchema.safeParse(field.name).error?.issues ?? []) {
      ctx.addIssue({ code: "custom", path: ["name"], message: issue.message });
    }
  });

export type PluginSetting = z.output<typeof PluginSettingSchema>;

/**
 * A secret (ADR 0025): never returned by the API nor exported. A value
 * entered in the admin is stored encrypted; `cms.config.ts` and the config
 * export give it as `{ "$env": NAME }`.
 */
export const PluginSecretSchema = z.strictObject({
  name: PluginSettingNameSchema,
  label: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  /**
   * The variable suggested in the admin and the export. A missing secret
   * never stops the boot: it is logged, and reading it throws.
   */
  env: EnvNameSchema,
  /**
   * The plugin makes this secret itself (ADR 0039, ADR 0060): its `activate`
   * creates it whenever it does not exist, as after a restore without the
   * key. System then says a new one was made, rather than asking for it.
   */
  generated: z.boolean().default(false),
});

export type PluginSecret = z.output<typeof PluginSecretSchema>;

/** The settings part of `plugin.json`: its fields, spread into the manifest's. */
export const pluginSettingsShape = {
  settings: z.array(PluginSettingSchema).max(64).default([]),
  secrets: z.array(PluginSecretSchema).max(32).default([]),
  /** Translations of the settings' and secrets' labels, by name. */
  settingLabels: z.record(z.string(), ThemeLabelTranslationsSchema).default({}),
  /** Translations of their descriptions, by name: for one that has a description. */
  settingDescriptions: z.record(z.string(), DescriptionTranslationsSchema).default({}),
};

/** Names unique among settings and secrets, and labels only for those that exist. */
export function checkPluginSettings(
  manifest: {
    settings: readonly { name: string; description?: string | undefined }[];
    secrets: readonly { name: string; description?: string | undefined }[];
    settingLabels: Readonly<Record<string, unknown>>;
    settingDescriptions: Readonly<Record<string, unknown>>;
  },
  ctx: z.core.$RefinementCtx<unknown>,
): void {
  const seen = new Set<string>();
  const names = (list: readonly { name: string }[], key: "settings" | "secrets") => {
    list.forEach((item, index) => {
      if (seen.has(item.name)) {
        ctx.addIssue({
          code: "custom",
          path: [key, index, "name"],
          message: `"${item.name}" is listed twice among settings and secrets`,
        });
      }
      seen.add(item.name);
    });
  };
  names(manifest.settings, "settings");
  names(manifest.secrets, "secrets");
  for (const name of Object.keys(manifest.settingLabels)) {
    if (!seen.has(name)) {
      ctx.addIssue({
        code: "custom",
        path: ["settingLabels", name],
        message: `No setting or secret "${name}"`,
      });
    }
  }
  const described = new Set(
    [...manifest.settings, ...manifest.secrets]
      .filter((item) => item.description !== undefined)
      .map((item) => item.name),
  );
  for (const name of Object.keys(manifest.settingDescriptions)) {
    if (!described.has(name)) {
      ctx.addIssue({
        code: "custom",
        path: ["settingDescriptions", name],
        message: seen.has(name)
          ? `"${name}" has no description to translate`
          : `No setting or secret "${name}"`,
      });
    }
  }
}

/** Where every plugin's settings live: `plugin.<package name>.<setting>` (ADR 0039). */
export const PLUGIN_SETTING_PREFIX = "plugin.";

/** The key of a plugin's setting or secret in `cms_settings` and `config/settings.json`. */
export const pluginSettingKey = (plugin: string, name: string): string =>
  `${PLUGIN_SETTING_PREFIX}${plugin}.${name}`;

/**
 * The plugin and the setting of a key, or `null`. A package name may hold
 * dots, a setting's name never does: the last dot separates them.
 */
export function pluginOfSettingKey(key: string): { plugin: string; name: string } | null {
  if (!key.startsWith(PLUGIN_SETTING_PREFIX)) return null;
  const rest = key.slice(PLUGIN_SETTING_PREFIX.length);
  const dot = rest.lastIndexOf(".");
  if (dot <= 0) return null;
  const plugin = rest.slice(0, dot);
  const name = rest.slice(dot + 1);
  return PackageNameSchema.safeParse(plugin).success &&
    PluginSettingNameSchema.safeParse(name).success
    ? { plugin, name }
    : null;
}

/** Settings hold no rich text. */
const NO_DOCUMENTS: DocumentRules = { draft: DocumentSchema, publish: DocumentSchema };

/**
 * What a setting's value may be: its field's rules, `null` when unset. A
 * required setting refuses `null` once it is written.
 */
export function pluginSettingValueSchema(setting: PluginSetting): z.ZodType {
  const value = fieldValueSchema(setting, NO_DOCUMENTS, "publish");
  return setting.required ? value : value.nullable();
}

/** A setting's value when nothing is stored: its default, else `null`. */
export const pluginSettingDefault = (setting: PluginSetting): unknown =>
  "default" in setting && setting.default !== undefined ? setting.default : null;
