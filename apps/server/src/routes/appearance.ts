import {
  type Actor,
  ConflictError,
  type DiscoveredTheme,
  resolveTokens,
  type SettingsService,
  ValidationError,
} from "@coreleaf/core";
import { themeSettingDefault, themeSettingKey, themeTokensSettingKey } from "@coreleaf/schema";
import {
  type AppearanceSettingsResponse,
  type AppearanceThemesResponse,
  type AppearanceToken,
  type AppearanceTokensResponse,
  api,
  type ThemeVersionResponse,
  themeUploadsApi,
} from "@coreleaf/sdk";
import type { SystemState } from "../app.ts";
import { declaredLength } from "../http/declared-length.ts";
import type { RouteRegistry } from "../http/registry.ts";

export interface AppearanceRoutesContext {
  settings: SettingsService;
  system: SystemState;
}

const THEME_ACTIVE = "theme.active";

/**
 * Settings → Appearance (phase 3 step 2e). Every write goes through the
 * settings service, as `PUT /api/settings` does, so the locks, validation,
 * effects and log are the same by either path; only the issues' paths are
 * renamed to this route's body.
 */
export function appearanceRoutes(routes: RouteRegistry, context: AppearanceRoutesContext): void {
  const { settings, system } = context;
  const { themes } = system;
  const access = { capability: "theme:manage" } as const;

  function themeView(theme: DiscoveredTheme): AppearanceThemesResponse["themes"][number] {
    const manifest = theme.problem === null ? theme.manifest : null;
    return {
      source: theme.source,
      name: theme.name,
      version: theme.version,
      base: theme.base,
      uploaded: theme.uploaded,
      active: themes.active()?.name === theme.name && theme.name !== null,
      problem: theme.problem,
      namedTemplates: Object.fromEntries(
        Object.entries(manifest?.namedTemplates ?? {}).map(([collection, templates]) => [
          collection,
          Object.entries(templates).map(([name, label]) => ({ name, ...label })),
        ]),
      ),
      menuLocations: Object.entries(manifest?.menuLocations ?? {}).map(([name, label]) => ({
        name,
        ...label,
      })),
      versions: themes.versionsOf(theme.name ?? theme.source),
    };
  }

  /** What a theme's manifest would change: entries' templates it does not offer, locations unfilled. */
  async function differences(manifest: DiscoveredTheme["manifest"]) {
    const offered = manifest?.namedTemplates ?? {};
    const counts = await system.templateCounts();
    const assigned = new Set(await system.menuLocations());
    return {
      templates: counts.filter(
        ({ collection, template }) => offered[collection]?.[template] === undefined,
      ),
      unassignedLocations: Object.entries(manifest?.menuLocations ?? {})
        .filter(([name]) => !assigned.has(name))
        .map(([name, label]) => ({ name, ...label })),
    };
  }

  /** The dry run of another version of an uploaded theme, or that version put in use. */
  async function useVersion(
    actor: Actor,
    name: string,
    version: string | null,
    confirm: boolean,
  ): Promise<ThemeVersionResponse> {
    if (version === null) {
      throw ValidationError.at(["theme"], `${name} has no previous version to return to`);
    }
    const next = themes.candidate(name, version, { actor });
    if (next.problem !== null) {
      throw ValidationError.at(
        ["version"],
        `${name} ${version} cannot be used: ${next.problem.field}: ${next.problem.message}`,
        "theme_unusable",
      );
    }
    if (!confirm) {
      const current = themes
        .available()
        .find((theme) => theme.name === name || theme.source === name);
      const stored = (await settings.value(themeTokensSettingKey(next.name ?? name))) as Record<
        string,
        Record<string, unknown>
      >;
      const before = new Set(
        current?.manifest == null ? [] : resolveTokens(current.manifest, stored).ignored,
      );
      const after = next.manifest === null ? [] : resolveTokens(next.manifest, stored).ignored;
      return {
        status: "preview",
        from: current?.version ?? null,
        to: version,
        ...(await differences(next.manifest)),
        tokens: after.filter((token) => !before.has(token)),
      };
    }
    await themes.useVersion(name, version, { actor });
    return { status: "applied", themes: themesView() };
  }

  const themesView = (): AppearanceThemesResponse => ({
    requested: themes.requested(),
    locked: settings.registry.isLocked(THEME_ACTIVE),
    restartRequired: themes.restartRequired(),
    allowUploads: themes.uploadsAllowed(),
    themes: themes.available().map(themeView),
  });

  /** Runs a change through the settings service, its issues renamed for this body. */
  async function change(
    values: Record<string, unknown>,
    actor: Actor,
    rename: (path: (string | number)[]) => (string | number)[],
  ): Promise<string[]> {
    try {
      return (await settings.update(values, { actor })).notices;
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      throw new ValidationError(
        error.issues.map((issue) => ({ ...issue, path: rename([...issue.path]) })),
      );
    }
  }

  async function tokensView(): Promise<AppearanceTokensResponse> {
    const active = themes.active();
    if (active === null) {
      throw new ConflictError("No theme is in use: the base theme cannot be loaded");
    }
    const key = themeTokensSettingKey(active.name);
    const stored = (await settings.value(key)) as Record<string, Record<string, unknown>>;
    const { manifest } = active;
    const { ignored } = resolveTokens(manifest, stored);
    const override = (group: string, name: string) =>
      ignored.includes(`${group}.${name}`) ? null : (stored[group]?.[name] ?? null);
    const tokens: AppearanceToken[] = [
      ...Object.entries(manifest.tokens.colors).map(([name, value]) => ({
        group: "colors" as const,
        name,
        label: manifest.tokenLabels.colors[name] ?? null,
        default: value,
        override: override("colors", name) as string | null,
      })),
      ...Object.entries(manifest.tokens.spacing).map(([name, value]) => ({
        group: "spacing" as const,
        name,
        label: manifest.tokenLabels.spacing[name] ?? null,
        default: value,
        override: override("spacing", name) as string | null,
      })),
      ...Object.entries(manifest.tokens.typography).map(([name, value]) => ({
        group: "typography" as const,
        name,
        label: manifest.tokenLabels.typography[name] ?? null,
        default: value,
        override: override("typography", name) as { font: string; weight?: number } | null,
      })),
    ];
    return {
      theme: active.name,
      locked: settings.registry.isLocked(key),
      tokens,
      fonts: Object.entries(manifest.fonts).map(([id, { label, translations }]) => ({
        id,
        label,
        translations,
      })),
      ignored,
    };
  }

  routes.implement(api.appearance.themes, { access, handler: () => themesView() });

  // Nothing of the theme runs: it is checked and kept, ready to activate (ADR 0044).
  routes.implement(themeUploadsApi.upload, {
    access: { capability: "plugins:install" },
    input: { keys: { body: ["body"] } },
    async handler({ actor, body, c }) {
      const result = await themes.upload(body, declaredLength(c.req.header("content-length")), {
        actor,
      });
      return {
        status: result.status,
        theme: result.name,
        version: result.version,
        themes: await themesView(),
      };
    },
  });

  routes.implement(api.appearance.activate, {
    access,
    async handler({ actor, body }) {
      const theme = themes
        .available()
        .find((candidate) => candidate.name === body.theme || candidate.source === body.theme);
      if (theme === undefined || theme.name === null) {
        throw ValidationError.at(["theme"], `"${body.theme}" is not a theme of this site`);
      }
      if (theme.problem !== null) {
        throw ValidationError.at(
          ["theme"],
          `${body.theme} cannot be used: ${theme.problem.field}: ${theme.problem.message}`,
          "theme_unusable",
        );
      }
      if (settings.registry.isLocked(THEME_ACTIVE)) {
        throw ValidationError.at(
          ["theme"],
          `"${THEME_ACTIVE}" is set in cms.config.ts; change it there`,
          "setting_locked",
        );
      }
      if (body.confirm !== true) {
        return {
          status: "preview" as const,
          from: themes.requested(),
          to: theme.name,
          ...(await differences(theme.manifest)),
        };
      }
      // If the theme stopped loading since it was listed, the effect refuses
      // it before anything is stored: an error, never half an activation.
      const notices = await change({ [THEME_ACTIVE]: theme.name }, actor, (path) =>
        path[0] === THEME_ACTIVE ? ["theme", ...path.slice(1)] : path,
      );
      return { status: "applied" as const, notices, themes: themesView() };
    },
  });

  // Another version runs code the server does not run yet: plugins:install (ADR 0044).
  const install = { capability: "plugins:install" } as const;

  routes.implement(themeUploadsApi.update, {
    access: install,
    async handler({ actor, body }) {
      if (body.version === undefined) {
        throw ValidationError.at(["version"], "Name the version to update to");
      }
      return useVersion(actor, body.theme, body.version, body.confirm === true);
    },
  });

  routes.implement(themeUploadsApi.rollback, {
    access: install,
    async handler({ actor, body }) {
      const target = themes.versionsOf(body.theme).rollback;
      return useVersion(actor, body.theme, target, body.confirm === true);
    },
  });

  routes.implement(themeUploadsApi.deleteVersions, {
    access: install,
    async handler({ actor, body }) {
      const result = await themes.deletePreviousVersions(body.theme, {
        actor,
        confirm: body.confirm,
      });
      return result.status === "needsConfirmation" ? result : { ...result, themes: themesView() };
    },
  });

  routes.implement(api.appearance.tokens, { access, handler: () => tokensView() });

  /** The active theme's settings with their values (ADR 0058). */
  async function settingsView(): Promise<AppearanceSettingsResponse> {
    const active = themes.active();
    if (active === null) {
      throw new ConflictError("No theme is in use: the base theme cannot be loaded");
    }
    const { manifest } = active;
    return {
      theme: active.name,
      settings: await Promise.all(
        manifest.settings.map(async (setting) => {
          const key = themeSettingKey(active.name, setting.name);
          return {
            setting,
            value: await settings.value(key),
            default: themeSettingDefault(setting),
            locked: settings.registry.isLocked(key),
            ignored: await settings.ignored(key),
          };
        }),
      ),
      settingLabels: manifest.settingLabels,
      settingDescriptions: manifest.settingDescriptions,
    };
  }

  routes.implement(api.appearance.settings, { access, handler: () => settingsView() });

  routes.implement(api.appearance.updateSettings, {
    access,
    async handler({ actor, body }) {
      const active = themes.active();
      if (active === null) {
        throw new ConflictError("No theme is in use: the base theme cannot be loaded");
      }
      const declared = new Set(active.manifest.settings.map((setting) => setting.name));
      const unknown = Object.keys(body.values).filter((name) => !declared.has(name));
      if (unknown.length > 0) {
        throw new ValidationError(
          unknown.map((name) => ({
            path: ["values", name],
            message: `The theme has no setting "${name}"`,
          })),
        );
      }
      const prefix = themeSettingKey(active.name, "");
      const notices = await change(
        Object.fromEntries(
          Object.entries(body.values).map(([name, value]) => [
            themeSettingKey(active.name, name),
            value,
          ]),
        ),
        actor,
        (path) =>
          typeof path[0] === "string" && path[0].startsWith(prefix)
            ? ["values", path[0].slice(prefix.length), ...path.slice(1)]
            : path,
      );
      return { ...(await settingsView()), notices };
    },
  });

  routes.implement(api.appearance.updateTokens, {
    access,
    async handler({ actor, body }) {
      const active = themes.active();
      if (active === null) {
        throw new ConflictError("No theme is in use: the base theme cannot be loaded");
      }
      const key = themeTokensSettingKey(active.name);
      const notices = await change({ [key]: body.overrides }, actor, (path) =>
        path[0] === key ? ["overrides", ...path.slice(1)] : path,
      );
      return { ...(await tokensView()), notices };
    },
  });
}
