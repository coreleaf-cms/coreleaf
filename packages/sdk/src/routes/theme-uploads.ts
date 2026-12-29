import { z } from "zod";
import { defineRoute, json } from "../route.ts";
import { AppearanceThemesResponseSchema, TemplateCountSchema } from "./appearance.ts";
import { ThemeLabelViewSchema } from "./entries.ts";

/** What an upload kept (ADR 0044). Nothing of the theme ran. */
export const UploadThemeResponseSchema = z.strictObject({
  status: z.enum(["stored", "alreadyStored"]),
  theme: z.string(),
  version: z.string(),
  themes: AppearanceThemesResponseSchema,
});

export type UploadThemeResponse = z.infer<typeof UploadThemeResponseSchema>;

export const ThemeVersionBodySchema = z.strictObject({
  theme: z.string().min(1),
  /** The kept version to use; a rollback leaves it out: the theme's rollback target. */
  version: z.string().min(1).optional(),
  /** Without it, nothing changes: the answer says what would. */
  confirm: z.boolean().optional(),
});

export const ThemeVersionResponseSchema = z.discriminatedUnion("status", [
  /** What using that version would change. Nothing changed yet. */
  z.strictObject({
    status: z.literal("preview"),
    from: z.string().nullable(),
    to: z.string(),
    /** Entries whose named template that version does not offer: they use the hierarchy's. */
    templates: z.array(TemplateCountSchema),
    /** Locations that version declares that no menu fills. */
    unassignedLocations: z.array(
      z.strictObject({ name: z.string(), ...ThemeLabelViewSchema.shape }),
    ),
    /** Stored token overrides that version does not use, as `group.name`: they are kept. */
    tokens: z.array(z.string()),
  }),
  z.strictObject({ status: z.literal("applied"), themes: AppearanceThemesResponseSchema }),
]);

export type ThemeVersionResponse = z.infer<typeof ThemeVersionResponseSchema>;

export const DeleteThemeVersionsResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("needsConfirmation"),
    versions: z.array(z.string()),
    /** The rollback's target is among them: no rollback is offered after. */
    endsRollback: z.boolean(),
  }),
  z.strictObject({
    status: z.literal("deleted"),
    versions: z.array(z.string()),
    themes: AppearanceThemesResponseSchema,
  }),
]);

export type DeleteThemeVersionsResponse = z.infer<typeof DeleteThemeVersionsResponseSchema>;

/**
 * Not in `api`: only Appearance, for an admin who may upload, uses it, so
 * the admin's first screen does not load it. `API_ROUTES` holds it.
 */
export const themeUploadsApi = {
  upload: defineRoute({
    method: "POST",
    path: "/api/appearance/themes/upload",
    summary:
      "Upload a theme as a zip, the raw bytes as the body (plugins:install): it is checked and kept; none of its code runs",
    body: "binary",
    response: json(UploadThemeResponseSchema, 201),
  }),
  update: defineRoute({
    method: "POST",
    path: "/api/appearance/themes/update",
    summary:
      "Make an uploaded theme use a newer kept version (plugins:install); without confirm, what would change",
    body: ThemeVersionBodySchema,
    response: json(ThemeVersionResponseSchema),
  }),
  rollback: defineRoute({
    method: "POST",
    path: "/api/appearance/themes/rollback",
    summary:
      "Return an uploaded theme to the version it came from (plugins:install); without confirm, what would change",
    body: ThemeVersionBodySchema,
    response: json(ThemeVersionResponseSchema),
  }),
  deleteVersions: defineRoute({
    method: "POST",
    path: "/api/appearance/themes/delete-versions",
    summary:
      "Delete an uploaded theme's versions older than the one in use (plugins:install); without confirm, which ones",
    body: z.strictObject({ theme: z.string().min(1), confirm: z.boolean().optional() }),
    response: json(DeleteThemeVersionsResponseSchema),
  }),
};
