// A theme's settings (ADR 0058): what a site's admin changes without touching
// a template, declared in `theme.json` with part of the field vocabulary:
// text (one line or several), URL, boolean, choice and image. The names are
// snake_case, as a template reads them (`settings.footer_text`). The values
// are site configuration, one key per setting, exported and imported with it.
import { z } from "zod";
import {
  BooleanFieldSchema,
  type DocumentRules,
  fieldValueSchema,
  MediaFieldSchema,
  SelectFieldSchema,
  TextFieldSchema,
  UrlFieldSchema,
} from "./collection.ts";
import { DocumentSchema } from "./document.ts";
import {
  DescriptionTranslationsSchema,
  PackageNameSchema,
  ThemeLabelTranslationsSchema,
} from "./theme.ts";

/** A theme setting's name: snake_case, as the template reads it. */
export const ThemeSettingNameSchema = z
  .string()
  .max(40)
  .regex(/^[a-z][a-z0-9_]*$/, "Use snake_case, e.g. footer_text");

/** The most settings a theme declares. */
export const MAX_THEME_SETTINGS = 32;

const name = { name: ThemeSettingNameSchema };

/** Options that mean something only in a collection's table, form or public site. */
const COLLECTION_ONLY = ["filterable", "renamedFrom", "public"] as const;

/** A theme's setting: `text`, `url`, `boolean`, `select`, or `media` for an image. */
export const ThemeSettingSchema = z
  .discriminatedUnion("type", [
    TextFieldSchema.safeExtend(name),
    UrlFieldSchema.safeExtend(name),
    BooleanFieldSchema.safeExtend(name),
    SelectFieldSchema.safeExtend(name),
    MediaFieldSchema.safeExtend(name),
  ])
  .superRefine((setting, ctx) => {
    for (const key of COLLECTION_ONLY) {
      if (setting[key] !== undefined) {
        ctx.addIssue({ code: "custom", path: [key], message: `A setting has no ${key}` });
      }
    }
    if ((setting.admin as { placement?: unknown } | undefined)?.placement !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["admin", "placement"],
        message: "admin.placement only applies to a collection's fields",
      });
    }
    if (setting.type === "media") {
      if (setting.multiple) {
        ctx.addIssue({ code: "custom", path: ["multiple"], message: "A setting holds one image" });
      }
      if (setting.accept.some((type) => !type.startsWith("image/"))) {
        ctx.addIssue({ code: "custom", path: ["accept"], message: "A setting holds an image" });
      }
      if (setting.required) {
        ctx.addIssue({
          code: "custom",
          path: ["required"],
          message: "An image setting cannot be required: a theme has no image to start with",
        });
      }
    }
  });

export type ThemeSetting = z.output<typeof ThemeSettingSchema>;

/** The settings part of `theme.json`, spread into the manifest's. */
export const themeSettingsShape = {
  settings: z.array(ThemeSettingSchema).max(MAX_THEME_SETTINGS).default([]),
  /** Translations of the settings' labels, by name. */
  settingLabels: z.record(z.string(), ThemeLabelTranslationsSchema).default({}),
  /** Translations of their descriptions, by name: for one that has a description. */
  settingDescriptions: z.record(z.string(), DescriptionTranslationsSchema).default({}),
};

/** Names unique, and labels and descriptions only for settings that have them. */
export function checkThemeSettings(
  manifest: {
    settings: readonly { name: string; description?: string | undefined }[];
    settingLabels: Readonly<Record<string, unknown>>;
    settingDescriptions: Readonly<Record<string, unknown>>;
  },
  ctx: z.core.$RefinementCtx<unknown>,
): void {
  const seen = new Set<string>();
  manifest.settings.forEach((setting, index) => {
    if (seen.has(setting.name)) {
      ctx.addIssue({
        code: "custom",
        path: ["settings", index, "name"],
        message: `"${setting.name}" is listed twice`,
      });
    }
    seen.add(setting.name);
  });
  for (const label of Object.keys(manifest.settingLabels)) {
    if (!seen.has(label)) {
      ctx.addIssue({
        code: "custom",
        path: ["settingLabels", label],
        message: `No setting "${label}"`,
      });
    }
  }
  const described = new Set(
    manifest.settings.filter((setting) => setting.description !== undefined).map((s) => s.name),
  );
  for (const key of Object.keys(manifest.settingDescriptions)) {
    if (!described.has(key)) {
      ctx.addIssue({
        code: "custom",
        path: ["settingDescriptions", key],
        message: seen.has(key) ? `The setting "${key}" has no description` : `No setting "${key}"`,
      });
    }
  }
}

/** The prefix of a theme setting's key: `theme.settings.<theme>.<name>`. */
export const THEME_SETTING_PREFIX = "theme.settings.";

export const themeSettingKey = (theme: string, setting: string): string =>
  `${THEME_SETTING_PREFIX}${theme}.${setting}`;

/** The theme and the setting of a `theme.settings.<theme>.<name>` key, or `null`. */
export function themeOfSettingKey(key: string): { theme: string; name: string } | null {
  if (!key.startsWith(THEME_SETTING_PREFIX)) return null;
  const rest = key.slice(THEME_SETTING_PREFIX.length);
  const dot = rest.lastIndexOf(".");
  if (dot <= 0) return null;
  const theme = rest.slice(0, dot);
  const name = rest.slice(dot + 1);
  return PackageNameSchema.safeParse(theme).success &&
    ThemeSettingNameSchema.safeParse(name).success
    ? { theme, name }
    : null;
}

/** Settings hold no rich text. */
const NO_DOCUMENTS: DocumentRules = { draft: DocumentSchema, publish: DocumentSchema };

/** What a theme setting's value may be: its field's rules, `null` when unset. */
export function themeSettingValueSchema(setting: ThemeSetting): z.ZodType {
  const value = fieldValueSchema(setting, NO_DOCUMENTS, "publish");
  return setting.required ? value : value.nullable();
}

/** A theme setting's value when nothing is stored: its default, else `null`. */
export const themeSettingDefault = (setting: ThemeSetting): unknown =>
  "default" in setting && setting.default !== undefined ? setting.default : null;
