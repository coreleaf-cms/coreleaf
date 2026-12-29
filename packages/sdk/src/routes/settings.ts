import { z } from "zod";
import { defineRoute, json } from "../route.ts";
import { SecretStatusSchema } from "./config.ts";

/**
 * A setting as the admin sees it (ADR 0025). `value` is the one in use; a
 * secret's value is never returned, only where it stands.
 */
export const SettingSchema = z.strictObject({
  key: z.string(),
  /** Set in `cms.config.ts`: read-only. */
  locked: z.boolean(),
  /** `null` for a secret, and for a setting without a value or default. */
  value: z.unknown(),
  secret: SecretStatusSchema.nullable(),
});

export type Setting = z.infer<typeof SettingSchema>;

export const SettingsResponseSchema = z.strictObject({
  settings: z.array(SettingSchema),
  /** Whether secrets can be entered by value: there is an encryption key. */
  encryption: z.strictObject({ available: z.boolean() }),
  /** The server's own limits: `media.maxBytes` can never be above `maxUploadBytes`. */
  limits: z.strictObject({ maxUploadBytes: z.number().int().positive() }),
});

export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;

export const UpdateSettingsResponseSchema = SettingsResponseSchema.extend({
  /**
   * What followed the change and had to be worked around, such as a theme
   * that could not be used: the change is stored all the same (ADR 0025).
   */
  notices: z.array(z.string()),
});

export type UpdateSettingsResponse = z.infer<typeof UpdateSettingsResponseSchema>;

/**
 * The `details` of a change of the site's language that needs `confirm`: its
 * content moves to the new locale (ADR 0012).
 */
export const LocaleChangeDetailsSchema = z.object({
  locale: z.object({
    from: z.string(),
    to: z.string(),
    entries: z.number().int(),
    singletons: z.number().int(),
  }),
});

export type LocaleChangeDetails = z.infer<typeof LocaleChangeDetailsSchema>;

export const UpdateSettingsBodySchema = z.strictObject({
  /**
   * Only the settings that change. A secret takes its value as text (stored
   * encrypted), `{ "$env": "NAME" }`, or `null` to remove it.
   */
  values: z.record(z.string(), z.unknown()),
  /** Confirms a destructive effect, such as published posts that move. */
  confirm: z.boolean().optional(),
});

/** The site's settings (ADR 0010, ADR 0025). */
export const settings = {
  list: defineRoute({
    method: "GET",
    path: "/api/settings",
    summary: "Every setting with its value, or its status for a secret",
    response: json(SettingsResponseSchema),
  }),
  update: defineRoute({
    method: "PUT",
    path: "/api/settings",
    summary: "Change some settings; locked ones are refused, destructive effects need confirm",
    body: UpdateSettingsBodySchema,
    response: json(UpdateSettingsResponseSchema),
  }),
};
