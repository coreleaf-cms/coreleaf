import {
  ColorTokenSchema,
  LengthTokenSchema,
  ThemeSettingSchema,
  ThemeTokenOverridesSchema,
  TypographyTokenSchema,
} from "@coreleaf/schema";
import { z } from "zod";
import { defineRoute, json } from "../route.ts";
import { NamedTemplateSchema, ThemeLabelViewSchema } from "./entries.ts";

/**
 * Settings → Appearance (phase 3 step 2e, ADR 0026, ADR 0030). Every route
 * needs `theme:manage`; the writes go through the settings service, as
 * `PUT /api/settings` does: the same locks, validation, effects and log.
 */

const NameLabelSchema = z.strictObject({ name: z.string(), ...ThemeLabelViewSchema.shape });

/** A theme the site has: what `theme.json` says, and what stops it from being used. */
export const AppearanceThemeSchema = z.strictObject({
  /** How `cms.config.ts` names it (`./themes/dusk`), or the base theme's package name. */
  source: z.string(),
  name: z.string().nullable(),
  version: z.string().nullable(),
  base: z.boolean(),
  /** Uploaded from the admin (ADR 0044); `source` is then `upload:<name>@<version>`. */
  uploaded: z.boolean(),
  /** In use now. */
  active: z.boolean(),
  problem: z.strictObject({ field: z.string(), message: z.string() }).nullable(),
  /** Per collection; empty when the theme cannot be used. */
  namedTemplates: z.record(z.string(), z.array(NamedTemplateSchema)),
  menuLocations: z.array(NameLabelSchema),
  /** An uploaded theme's versions (ADR 0044); empty for the others. */
  versions: z.strictObject({
    /** Fixed: it was activated once, and keeps this version until it is updated. */
    pinned: z.boolean(),
    updates: z.array(z.string()),
    rollback: z.string().nullable(),
    previousVersions: z.array(z.string()),
    /** Activating it runs uploaded code that never ran: it needs `plugins:install`. */
    activationRunsNewCode: z.boolean(),
  }),
});

export type AppearanceTheme = z.infer<typeof AppearanceThemeSchema>;

export const AppearanceThemesResponseSchema = z.strictObject({
  /** The value of `theme.active`, even when the site fell back to the base theme. */
  requested: z.string(),
  /** `theme.active` is set in `cms.config.ts`: it cannot change here. */
  locked: z.boolean(),
  restartRequired: z.boolean(),
  /** `plugins.allowUploads` of `cms.config.ts`: themes may be uploaded as zips (ADR 0044). */
  allowUploads: z.boolean(),
  themes: z.array(AppearanceThemeSchema),
});

export type AppearanceThemesResponse = z.infer<typeof AppearanceThemesResponseSchema>;

export const ActivateThemeBodySchema = z.strictObject({
  /** A theme's package name, or its `source`. */
  theme: z.string().min(1),
  /** Without it, nothing changes: the answer says what would. */
  confirm: z.boolean().optional(),
});

/** Entries whose named template the theme would not offer, by collection and template. */
export const TemplateCountSchema = z.strictObject({
  collection: z.string(),
  template: z.string(),
  count: z.number().int().positive(),
});

export const ActivateThemeResponseSchema = z.discriminatedUnion("status", [
  /**
   * What activating would change. Informative: activating destroys nothing,
   * so there is no plan to check again when confirming.
   */
  z.strictObject({
    status: z.literal("preview"),
    from: z.string(),
    to: z.string(),
    /** Entries that keep their template, shown with the hierarchy's instead. */
    templates: z.array(TemplateCountSchema),
    /** Locations the new theme declares that no menu fills (ADR 0031). */
    unassignedLocations: z.array(NameLabelSchema),
  }),
  z.strictObject({
    status: z.literal("applied"),
    /** What followed the change had to work around, as from `PUT /api/settings`. */
    notices: z.array(z.string()),
    themes: AppearanceThemesResponseSchema,
  }),
]);

export type ActivateThemeResponse = z.infer<typeof ActivateThemeResponseSchema>;

const tokenOf = <T extends z.ZodType>(group: string, value: T) =>
  z.strictObject({
    group: z.literal(group),
    name: z.string(),
    /** The theme's label for it (`tokenLabels`); `null` shows its name. */
    label: ThemeLabelViewSchema.nullable(),
    default: value,
    /** What the site stores for it; `null` uses the default. */
    override: value.nullable(),
  });

export const AppearanceTokenSchema = z.discriminatedUnion("group", [
  tokenOf("colors", ColorTokenSchema),
  tokenOf("spacing", LengthTokenSchema),
  tokenOf("typography", TypographyTokenSchema),
]);

export type AppearanceToken = z.infer<typeof AppearanceTokenSchema>;

/** The tokens of the active theme, with the site's overrides (ADR 0030). */
export const AppearanceTokensResponseSchema = z.strictObject({
  theme: z.string(),
  /** `theme.tokens.<theme>` is set in `cms.config.ts`: every token is read-only. */
  locked: z.boolean(),
  tokens: z.array(AppearanceTokenSchema),
  /** The fonts a typography token may use. */
  fonts: z.array(z.strictObject({ id: z.string(), ...ThemeLabelViewSchema.shape })),
  /**
   * Stored overrides the theme does not accept (a token it dropped, a font it
   * no longer has), as `group.token`: their default is used, and they stay
   * stored in case the theme accepts them again.
   */
  ignored: z.array(z.string()),
});

export type AppearanceTokensResponse = z.infer<typeof AppearanceTokensResponseSchema>;

export const UpdateTokensBodySchema = z.strictObject({
  /** Every override of the active theme; a token left out uses its default. */
  overrides: ThemeTokenOverridesSchema,
});

export const UpdateTokensResponseSchema = AppearanceTokensResponseSchema.extend({
  notices: z.array(z.string()),
});

export type UpdateTokensResponse = z.infer<typeof UpdateTokensResponseSchema>;

/** A setting of the active theme, as `theme.json` declares it, with its value (ADR 0058). */
export const AppearanceSettingSchema = z.strictObject({
  setting: ThemeSettingSchema,
  /** The value in use: set in `cms.config.ts`, stored, or the default. */
  value: z.unknown(),
  default: z.unknown(),
  /** Set in `cms.config.ts`: read-only here. */
  locked: z.boolean(),
  /** A stored value the theme no longer accepts: its default is shown until it is saved again. */
  ignored: z.boolean(),
});

export type AppearanceSetting = z.infer<typeof AppearanceSettingSchema>;

/** The active theme's settings (ADR 0058): empty when it declares none. */
export const AppearanceSettingsResponseSchema = z.strictObject({
  theme: z.string(),
  settings: z.array(AppearanceSettingSchema),
  /** Translations of the settings' labels and descriptions, by name (`theme.json`). */
  settingLabels: z.record(z.string(), z.record(z.string(), z.string())),
  settingDescriptions: z.record(z.string(), z.record(z.string(), z.string())),
});

export type AppearanceSettingsResponse = z.infer<typeof AppearanceSettingsResponseSchema>;

export const UpdateAppearanceSettingsBodySchema = z.strictObject({
  /** Some settings of the active theme, by name; one left out keeps its value. */
  values: z.record(z.string(), z.unknown()),
});

export const UpdateAppearanceSettingsResponseSchema = AppearanceSettingsResponseSchema.extend({
  notices: z.array(z.string()),
});

export type UpdateAppearanceSettingsResponse = z.infer<
  typeof UpdateAppearanceSettingsResponseSchema
>;

export const appearance = {
  themes: defineRoute({
    method: "GET",
    path: "/api/appearance/themes",
    summary: "The themes the site has, the active one, and what stops the others",
    response: json(AppearanceThemesResponseSchema),
  }),
  activate: defineRoute({
    method: "POST",
    path: "/api/appearance/themes/activate",
    summary:
      "Activate a theme; without confirm, only say what changes (entries whose named template it lacks)",
    body: ActivateThemeBodySchema,
    response: json(ActivateThemeResponseSchema),
  }),
  tokens: defineRoute({
    method: "GET",
    path: "/api/appearance/tokens",
    summary: "The active theme's tokens, with the site's overrides and those it ignores",
    response: json(AppearanceTokensResponseSchema),
  }),
  updateTokens: defineRoute({
    method: "PUT",
    path: "/api/appearance/tokens",
    summary: "Replace the site's overrides of the active theme's tokens",
    body: UpdateTokensBodySchema,
    response: json(UpdateTokensResponseSchema),
  }),
  settings: defineRoute({
    method: "GET",
    path: "/api/appearance/settings",
    summary: "The active theme's settings, as theme.json declares them, with their values",
    response: json(AppearanceSettingsResponseSchema),
  }),
  updateSettings: defineRoute({
    method: "PUT",
    path: "/api/appearance/settings",
    summary: "Change some of the active theme's settings, by name",
    body: UpdateAppearanceSettingsBodySchema,
    response: json(UpdateAppearanceSettingsResponseSchema),
  }),
};
