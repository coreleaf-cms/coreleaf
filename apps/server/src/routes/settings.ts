import type { SettingsService } from "@coreleaf/core";
import { api } from "@coreleaf/sdk";
import type { RouteRegistry } from "../http/registry.ts";

export interface SettingsRoutesContext {
  settings: SettingsService;
  /** Whether there is an encryption key, so secrets can be entered by value (ADR 0025). */
  encryption: () => boolean;
  /** The hard upload limit (`CMS_MAX_UPLOAD_BYTES`), the ceiling of `media.maxBytes`. */
  maxUploadBytes: number;
}

/** The site's settings (ADR 0010, ADR 0025). */
export function settingsRoutes(routes: RouteRegistry, context: SettingsRoutesContext): void {
  const { settings } = context;
  const access = { capability: "settings:manage" } as const;
  const encryption = () => ({ available: context.encryption() });
  const limits = { maxUploadBytes: context.maxUploadBytes };

  routes.implement(api.settings.list, {
    access,
    handler: async ({ actor }) => ({
      settings: await settings.list({ actor }),
      encryption: encryption(),
      limits,
    }),
  });

  routes.implement(api.settings.update, {
    access,
    // The service names settings by key: they are the keys of `values`.
    input: { rest: ["body", "values"] },
    async handler({ actor, body }) {
      const updated = await settings.update(body.values, { actor, confirm: body.confirm });
      return { ...updated, encryption: encryption(), limits };
    },
  });
}
