import { CreateUserInputSchema, LocaleTagSchema, SiteNameSchema } from "@coreleaf/schema";

/** The shortest password the installer accepts, for its form. */
export { MIN_PASSWORD_LENGTH } from "@coreleaf/schema";

import { z } from "zod";
import { defineRoute, json } from "../route.ts";
import { MeResponseSchema } from "./system.ts";

/** What the installer asks, and which answers `cms.config.ts` already gives (ADR 0024). */
export const InstallStatusResponseSchema = z.strictObject({
  siteName: z.strictObject({ value: z.string().nullable(), locked: z.boolean() }),
  /** The site's language: `defaultLocale`, and the only enabled locale. */
  locale: z.strictObject({ value: z.string(), locked: z.boolean() }),
  /**
   * The starter's sample content (ADR 0063): whether the site has a content
   * pack, and whether its box starts checked (only under `cms dev`).
   */
  sampleContent: z.strictObject({ available: z.boolean(), checked: z.boolean() }),
});

export type InstallStatusResponse = z.infer<typeof InstallStatusResponseSchema>;

export const InstallBodySchema = z.strictObject({
  /** The setup token printed in the server log. */
  token: z.string().min(1).max(200),
  /** Left out when `cms.config.ts` sets it. */
  siteName: SiteNameSchema.optional(),
  /** Left out when `cms.config.ts` sets the locales. */
  locale: LocaleTagSchema.optional(),
  admin: CreateUserInputSchema.pick({ name: true, email: true, password: true }),
  /**
   * Loads the sample content, as the new admin, once the site is installed;
   * the answer does not wait for it. Ignored when the site has no content pack.
   */
  sampleContent: z.boolean().optional(),
});

export type InstallBody = z.input<typeof InstallBodySchema>;

/**
 * The web installer (ADR 0024). Both routes answer `404` once the site has a
 * user. The install signs the new admin in: its response sets the session.
 */
export const install = {
  status: defineRoute({
    method: "GET",
    path: "/api/install",
    summary: "Whether the site waits to be installed, and what the installer asks",
    response: json(InstallStatusResponseSchema),
  }),
  run: defineRoute({
    method: "POST",
    path: "/api/install",
    summary: "Create the first admin with the setup token, store the site's name and language",
    body: InstallBodySchema,
    response: json(MeResponseSchema, 201),
  }),
};
