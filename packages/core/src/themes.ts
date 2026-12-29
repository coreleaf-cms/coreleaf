import type { Session } from "@coreleaf/db";
import type { Queries } from "@coreleaf/plugin-kit";
import { BASE_THEME } from "@coreleaf/schema";
import type { ThemeManifest } from "@coreleaf/schema/manifests";
import semver from "semver";
import {
  type AccessOptions,
  type Actor,
  type CapabilityRegistry,
  ForbiddenError,
} from "./access.ts";
import { ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import {
  type CompiledLiquidTheme,
  compileLiquidTheme,
  readLiquidThemeFiles,
} from "./liquid-theme.ts";
import { type PackageStore, versionsToDelete } from "./package-store.ts";
import type { SettingEffect } from "./settings.ts";
import { recordSiteNotices, type SiteNotice } from "./site-notices.ts";
import { readThemeAssets, ThemeAssetError, type ThemeAssets } from "./theme-assets.ts";
import {
  type DiscoveredTheme,
  discoverTheme,
  type PackageVersions,
  rediscoverTheme,
  type ThemeProblem,
} from "./theme-discovery.ts";
import { type ThemeVersions, writeThemeVersions } from "./theme-versions.ts";

/** A theme read, checked and compiled (ADR 0026, ADR 0058): what the site renders with. */
export interface ActiveTheme {
  readonly name: string;
  readonly version: string;
  readonly root: string;
  readonly base: boolean;
  readonly manifest: ThemeManifest;
  /** Its Liquid files, compiled (ADR 0058). */
  readonly liquid: CompiledLiquidTheme;
  /** Its files, read and hashed when it was activated (ADR 0029). */
  readonly assets: ThemeAssets;
  /** Every data block's queries, by template: what the notices of references read (ADR 0027). */
  readonly queries: readonly { readonly template: string; readonly queries: Queries }[];
}

/** The source of the theme notices among the site notices. */
const NOTICES = "themes";

export class ThemeLoadError extends Error {
  readonly problem: ThemeProblem;
  constructor(problem: ThemeProblem) {
    super(problem.message);
    this.name = "ThemeLoadError";
    this.problem = problem;
  }
}

const refuse = (field: string, message: string): never => {
  throw new ThemeLoadError({ field, message });
};

/**
 * Reads and compiles a discovered theme's Liquid files, and reads its
 * assets (ADR 0058): nothing of it runs. A problem refuses it.
 */
export function loadTheme(
  theme: DiscoveredTheme,
  options: { assetsMaxBytes?: number | undefined } = {},
): ActiveTheme {
  const { name, version, root, manifest } = theme;
  if (theme.problem !== null) throw new ThemeLoadError(theme.problem);
  if (name === null || version === null || root === null || manifest === null) {
    return refuse("theme", "The theme was not read");
  }
  const read = readLiquidThemeFiles(root);
  const compiled = compileLiquidTheme(read.files, manifest);
  const [first] = [...read.problems, ...compiled.problems];
  if (first !== undefined || compiled.theme === null) {
    const where = first?.line == null ? (first?.file ?? "theme") : `${first.file}:${first.line}`;
    return refuse("templates", `${where}: ${first?.message ?? "The theme was not compiled"}`);
  }
  let assets: ThemeAssets;
  try {
    assets = readThemeAssets(name, root, manifest, options.assetsMaxBytes);
  } catch (error) {
    if (error instanceof ThemeAssetError) return refuse(error.field, error.message);
    throw error;
  }
  return {
    name,
    version,
    root,
    base: theme.base,
    manifest,
    liquid: compiled.theme,
    assets,
    queries: compiled.theme.allQueries,
  };
}

export interface ThemesOptions {
  session: Session;
  /** What `discoverThemes` found: the base theme first. */
  discovered: readonly DiscoveredTheme[];
  log: { info(message: string): void; warn(message: string): void };
  /** What the active theme's files may weigh; default `THEME_ASSETS_MAX_BYTES`. For tests. */
  assetsMaxBytes?: number | undefined;
  /** Uploads from the admin (ADR 0044); without it, they are refused. */
  uploads?: ThemeUploads | undefined;
  /** The versions a theme read again is checked against: `reload` needs them. */
  versions?: PackageVersions | undefined;
  /**
   * `cms.config.ts` `defaultTheme` (ADR 0064): where a site goes when the
   * theme it was set to is no longer on it. A theme that does not load still
   * falls back to the base theme: the default may be the one that broke.
   */
  defaultTheme?: string | undefined;
}

/** Uploads of themes from the admin (ADR 0044). */
export interface ThemeUploads {
  store: PackageStore;
  /** `cms.config.ts` `plugins.allowUploads`: it covers themes too. */
  allowed: boolean;
  versions: PackageVersions;
  capabilities: CapabilityRegistry;
  /** Registers the settings of the tokens of a theme discovered after the boot (ADR 0030). */
  registerSettings?: ((theme: DiscoveredTheme) => void) | undefined;
  /** The versions uploaded themes use, as stored at boot (`readThemeVersions`). */
  pinned?: ThemeVersions | undefined;
  /** The active theme's version changed while the site runs: the page cache is emptied. */
  changed?: (() => void) | undefined;
}

/** The versions of an uploaded theme (ADR 0044); empty for the others. */
export interface ThemeVersionsView {
  /** Its version is fixed: it was activated once. */
  pinned: boolean;
  /** Uploaded versions newer than the one it uses, newest first. */
  updates: string[];
  /** The version "Roll back" returns to: the last update's origin, or the newest older one kept. */
  rollback: string | null;
  /** Uploaded versions older than the one it uses, newest first. */
  previousVersions: string[];
  /** Activating it serves uploaded files never served, island scripts included: it needs `plugins:install`. */
  activationRunsNewCode: boolean;
}

export type ThemeVersionsDeletion =
  | { status: "needsConfirmation"; versions: string[]; endsRollback: boolean }
  | { status: "deleted"; versions: string[] };

/** What an upload kept, and the theme as the site now lists it. */
export interface ThemeUploadResult {
  status: "stored" | "alreadyStored";
  name: string;
  version: string;
  theme: DiscoveredTheme | null;
}

export interface Themes {
  /** The themes the site may activate, and those it refused with their problem. */
  available(): readonly DiscoveredTheme[];
  /** The theme the site renders with; `null` when not even the base theme loads. */
  active(): ActiveTheme | null;
  /** The value of `theme.active` the site was asked for, even when it fell back. */
  requested(): string;
  /** Why not even the base theme loads, while `active()` is `null`. */
  baseProblem(): ThemeProblem | null;
  /** Loads the requested theme at boot, falling back to the base theme. */
  start(requested: string): Promise<void>;
  /** Whether themes may be uploaded as zips (`plugins.allowUploads`, ADR 0044). */
  uploadsAllowed(): boolean;
  /**
   * Always `false`: a theme is files, read and compiled when activated (ADR
   * 0058); kept for the API's shape.
   */
  restartRequired(): boolean;
  /**
   * Development only (ADR 0058): reads the active theme again from its
   * folder, unless it was uploaded, and uses it when it changed and loads.
   * `true` when it changed: the caller empties the page cache. A version
   * that does not load leaves the last one in use, with a warning.
   */
  reload(): Promise<boolean>;
  /** The named templates the active theme offers for a collection, in `theme.json` order. */
  namedTemplates(collection: string): readonly NamedTemplate[];
  /** The effect of `theme.active` (ADR 0026). */
  readonly effect: SettingEffect;
  /**
   * Reads, checks and keeps a theme uploaded as a zip (ADR 0044), with
   * `plugins:install`; nothing of it runs. It becomes available to activate;
   * the active theme keeps the version it runs.
   */
  upload(
    body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
    declaredLength: number | null,
    options: AccessOptions,
  ): Promise<ThemeUploadResult>;
  /** The versions of an uploaded theme: what it may update or roll back to. */
  versionsOf(name: string): ThemeVersionsView;
  /**
   * A kept version of an uploaded theme, read without compiling it: what
   * an update or a rollback's dry run compares. Needs `plugins:install`.
   */
  candidate(name: string, version: string, access: AccessOptions): DiscoveredTheme;
  /**
   * Makes an uploaded theme use another kept version (ADR 0044): an update or
   * a rollback, which serves other files, so it needs `plugins:install`. The active
   * theme's new version is loaded first: if it does not load, nothing
   * changes. A theme not active only changes the version it is fixed to.
   */
  useVersion(name: string, version: string, access: AccessOptions): Promise<void>;
  /** Deletes the uploaded versions older than the one in use. */
  deletePreviousVersions(
    name: string,
    access: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<ThemeVersionsDeletion>;
}

/** A named template a theme offers for a collection (ADR 0027). */
export interface NamedTemplate {
  readonly name: string;
  readonly label: string;
  /** The label's translations for the admin, by locale (ADR 0026). */
  readonly translations: Readonly<Record<string, string>>;
}

const who = (actor: Actor) =>
  actor.type === "user" ? `user ${actor.id}` : actor.type === "system" ? "the system" : "a visitor";

/** The active theme, its fallbacks and their notices (ADR 0026). */
export function createThemes(options: ThemesOptions): Themes {
  const { log } = options;
  const pinned: ThemeVersions = { ...options.uploads?.pinned };
  // A theme fixed to a version that is gone never runs another one in silence (ADR 0044).
  const unpinnedVersion = (theme: DiscoveredTheme): DiscoveredTheme => {
    const pin = theme.name === null || !theme.uploaded ? undefined : pinned[theme.name];
    return pin === undefined || pin.version === theme.version || theme.problem !== null
      ? theme
      : {
          ...theme,
          problem: {
            field: "version",
            message: `Its version ${pin.version} is not on disk (${theme.version} is)`,
          },
        };
  };
  // Uploads add to it while the site runs (ADR 0044).
  const discovered: DiscoveredTheme[] = options.discovered.map(unpinnedVersion);
  let active: ActiveTheme | null = null;
  let requested = BASE_THEME;
  let baseProblem: ThemeProblem | null = null;
  let prepared: { value: string; theme: ActiveTheme | null; problem: ThemeProblem | null } | null =
    null;

  const find = (name: string) =>
    discovered.find((theme) => theme.name === name || theme.source === name);

  async function tryLoad(
    name: string,
  ): Promise<{ theme: ActiveTheme | null; problem: ThemeProblem | null }> {
    const theme = find(name);
    if (theme === undefined) {
      return {
        theme: null,
        problem: { field: "theme.active", message: `"${name}" is not an available theme` },
      };
    }
    return loadDiscovered(theme);
  }

  async function loadDiscovered(
    theme: DiscoveredTheme,
  ): Promise<{ theme: ActiveTheme | null; problem: ThemeProblem | null }> {
    if (theme.problem !== null) return { theme: null, problem: theme.problem };
    try {
      return { theme: loadTheme(theme, { assetsMaxBytes: options.assetsMaxBytes }), problem: null };
    } catch (error) {
      if (error instanceof ThemeLoadError) return { theme: null, problem: error.problem };
      const message = error instanceof Error ? error.message : String(error);
      return { theme: null, problem: { field: "theme", message } };
    }
  }

  /** The requested theme, or the base theme, with the notices of the whole picture. */
  async function settle(
    name: string,
    loaded: { theme: ActiveTheme | null; problem: ThemeProblem | null },
  ): Promise<SiteNotice[]> {
    const notices: SiteNotice[] = discovered
      .filter((theme) => !theme.base && theme.problem !== null)
      .map((theme) => ({
        code: "theme_refused",
        subject: `theme:${theme.source}`,
        message: `The theme ${theme.source} cannot be used: ${theme.problem?.field}: ${theme.problem?.message}`,
      }));
    let next = loaded.theme;
    let failedBase: ThemeProblem | null = null;
    const byDefault = options.defaultTheme;
    if (
      next === null &&
      find(name) === undefined &&
      byDefault !== undefined &&
      byDefault !== name &&
      byDefault !== BASE_THEME
    ) {
      next = (await tryLoad(byDefault)).theme;
      if (next !== null) {
        notices.push({
          code: "theme_fallback",
          subject: `theme:${name}`,
          message: `The theme ${name} is not on this site; the site uses its default theme, ${byDefault} (defaultTheme in cms.config.ts)`,
        });
      }
    }
    if (next === null && loaded.problem !== null) {
      if (name !== BASE_THEME) {
        const which =
          name === byDefault
            ? `default theme ${name} (defaultTheme in cms.config.ts)`
            : `theme ${name}`;
        notices.push({
          code: "theme_fallback",
          subject: `theme:${name}`,
          message: `The ${which} cannot be used (${loaded.problem.field}: ${loaded.problem.message}); the site uses the base theme`,
        });
      }
      const base =
        name === BASE_THEME ? { theme: null, problem: loaded.problem } : await tryLoad(BASE_THEME);
      next = base.theme;
      if (next === null) {
        failedBase = base.problem;
        notices.push({
          code: "theme_unavailable",
          subject: `theme:${BASE_THEME}`,
          message: `The base theme cannot be used (${base.problem?.field}: ${base.problem?.message}): the site answers 503 until it is fixed`,
        });
      }
    }
    active = next;
    requested = name;
    baseProblem = next === null ? failedBase : null;
    try {
      await recordSiteNotices(options.session, NOTICES, notices, (message) => log.warn(message));
    } catch (error) {
      // The theme in use matters more than its notices: keep it, and say so in the log.
      const reason = error instanceof Error ? error.message : String(error);
      log.warn(`The theme notices could not be stored: ${reason}`);
    }
    return notices;
  }

  /**
   * The one way a theme becomes active, at boot and after `theme.active` is
   * stored: it never throws (`tryLoad` turns every error into a problem, and
   * notices that cannot be stored are logged) and is idempotent. Whatever
   * goes wrong, the stored value stays, the site uses the base theme (or
   * none), and the notices say why.
   */
  async function switchTo(
    name: string,
    loaded: { theme: ActiveTheme | null; problem: ThemeProblem | null } | null,
  ): Promise<SiteNotice[]> {
    return settle(name, loaded ?? (await tryLoad(name)));
  }

  async function upload(
    body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
    declaredLength: number | null,
    access: AccessOptions,
  ): Promise<ThemeUploadResult> {
    const uploads = options.uploads;
    if (uploads === undefined) {
      throw new ForbiddenError("Uploads are not available on this site", "plugins:install");
    }
    uploads.capabilities.require(access.actor, "plugins:install", "upload themes");
    if (!uploads.allowed) {
      throw new ForbiddenError(
        "Uploads are turned off in cms.config.ts (plugins.allowUploads): install themes with the deployment",
        "plugins:install",
      );
    }
    // The permission is checked before the body is read: nothing is written without it.
    const result = await uploads.store.receive(body, declaredLength, (zipPath) =>
      uploads.store.store(zipPath, {
        kind: "theme",
        declared: (_kind, name) =>
          discovered.some((theme) => theme.name === name && !theme.uploaded),
      }),
    );
    const { name, version, root } = result.version;
    const index = discovered.findIndex((theme) => theme.name === name);
    // A theme activated once keeps its version until it is updated (ADR 0044).
    if (active?.name !== name && pinned[name] === undefined) {
      const found = discoverTheme(root, uploads.versions, { name, version });
      if (index === -1) discovered.push(found);
      else discovered[index] = found;
      uploads.registerSettings?.(found);
    }
    return {
      status: result.status,
      name,
      version,
      theme: discovered.find((theme) => theme.name === name) ?? null,
    };
  }

  function uploadsOrRefuse(access: AccessOptions, action: string) {
    const uploads = options.uploads;
    if (uploads === undefined) {
      throw new ForbiddenError("Uploads are not available on this site", "plugins:install");
    }
    uploads.capabilities.require(access.actor, "plugins:install", action);
    return uploads;
  }

  /** The kept versions of an uploaded theme, newest first. */
  const storedVersions = (name: string) =>
    options.uploads?.store.versions("theme", name).map((item) => item.version) ?? [];

  /** The version an uploaded theme uses: the fixed one, else the one listed. */
  function currentVersion(name: string): string | null {
    return pinned[name]?.version ?? find(name)?.version ?? null;
  }

  function rollbackTarget(name: string): string | null {
    const current = currentVersion(name);
    if (current === null) return null;
    const stored = storedVersions(name);
    const from = pinned[name]?.from ?? null;
    if (from !== null && stored.includes(from)) return from;
    return stored.find((item) => semver.lt(item, current)) ?? null;
  }

  /** An uploaded theme, or why it cannot change version: `cms.config.ts` owns the others. */
  function uploadedTheme(name: string): DiscoveredTheme & { name: string } {
    const theme = find(name);
    if (theme === undefined || theme.name === null) {
      throw new NotFoundError(`"${name}" is not a theme of this site`);
    }
    if (!theme.uploaded) {
      throw new ConflictError(
        `${theme.name} is installed with the deployment: update it there, not from the admin`,
      );
    }
    return { ...theme, name: theme.name };
  }

  function candidate(name: string, version: string, access: AccessOptions): DiscoveredTheme {
    const uploads = uploadsOrRefuse(access, "update themes");
    const theme = uploadedTheme(name);
    const stored = uploads.store
      .versions("theme", theme.name)
      .find((item) => item.version === version);
    if (stored === undefined) {
      throw new NotFoundError(`No uploaded version ${version} of "${theme.name}"`);
    }
    return discoverTheme(stored.root, uploads.versions, { name: theme.name, version });
  }

  async function savePins(): Promise<void> {
    await writeThemeVersions(options.session, pinned);
  }

  /** Retention (ADR 0044): the version in use, the two previous ones and the rollback's. */
  async function retain(name: string): Promise<void> {
    const uploads = options.uploads;
    const current = currentVersion(name);
    if (uploads === undefined || current === null) return;
    const protect = new Set<string>();
    const target = rollbackTarget(name);
    if (target !== null) protect.add(target);
    for (const version of versionsToDelete(storedVersions(name), current, protect)) {
      await uploads.store.remove("theme", name, version);
      log.info(`Retention: the theme ${name} ${version} was deleted`);
    }
  }

  async function useVersion(name: string, version: string, access: AccessOptions): Promise<void> {
    const uploads = uploadsOrRefuse(access, "update themes");
    const theme = uploadedTheme(name);
    await uploads.store.locked(theme.name, async () => {
      const next = candidate(theme.name, version, access);
      if (next.problem !== null) {
        throw ValidationError.at(
          ["version"],
          `${theme.name} ${version} cannot be used: ${next.problem.field}: ${next.problem.message}`,
          "theme_unusable",
        );
      }
      const from = currentVersion(theme.name);
      if (from === version) return;
      if (active?.name === theme.name) {
        // Loaded before anything changes: a version that does not load leaves the site as it was.
        const loaded = await loadDiscovered(next);
        if (loaded.theme === null) {
          throw ValidationError.at(
            ["version"],
            `${theme.name} ${version} cannot be used: ${loaded.problem?.field}: ${loaded.problem?.message}`,
            "theme_unusable",
          );
        }
        replace(next);
        await settle(theme.name, loaded);
        uploads.changed?.();
      } else {
        replace(next);
      }
      // A rollback leaves nothing to roll back to: it is not an update.
      const update = from !== null && semver.gt(version, from);
      pinned[theme.name] = { version, from: update ? from : null };
      await savePins();
      uploads.registerSettings?.(next);
      log.info(
        `The theme ${theme.name} changed from ${from ?? "none"} to ${version} by ${who(access.actor)}`,
      );
      await retain(theme.name);
    });
  }

  /** Development (ADR 0058): the active theme read and compiled again, if its files changed. */
  async function reload(): Promise<boolean> {
    const current = active === null ? undefined : find(active.name);
    if (active === null || current === undefined || current.uploaded) return false;
    if (options.versions === undefined) return false;
    const before = active;
    const again = rediscoverTheme(current, options.versions);
    const loaded = await loadDiscovered(again);
    if (loaded.theme === null) {
      // The page keeps the last version that loaded; the log says what to fix.
      log.warn(
        `The theme ${current.source} did not reload: ${loaded.problem?.field}: ${loaded.problem?.message}`,
      );
      return false;
    }
    if (
      loaded.theme.liquid.hash === before.liquid.hash &&
      loaded.theme.assets.hash === before.assets.hash &&
      JSON.stringify(loaded.theme.manifest) === JSON.stringify(before.manifest)
    ) {
      return false;
    }
    replace(again);
    await settle(requested, loaded);
    log.info(`The theme ${current.source} changed on disk: reloaded`);
    return true;
  }

  function replace(theme: DiscoveredTheme): void {
    const index = discovered.findIndex((item) => item.name === theme.name);
    if (index === -1) discovered.push(theme);
    else discovered[index] = theme;
  }

  /** A theme activated for the first time is fixed to the version it runs (ADR 0044). */
  async function pin(name: string): Promise<void> {
    const theme = find(name);
    if (theme?.uploaded !== true || theme.name === null || theme.version === null) return;
    if (pinned[theme.name] !== undefined) return;
    pinned[theme.name] = { version: theme.version, from: null };
    await savePins();
  }

  return {
    upload,
    candidate,
    useVersion,
    versionsOf(name) {
      const theme = find(name);
      if (theme?.uploaded !== true || theme.name === null) {
        return {
          pinned: false,
          updates: [],
          rollback: null,
          previousVersions: [],
          activationRunsNewCode: false,
        };
      }
      const current = currentVersion(theme.name) ?? "0.0.0";
      const stored = storedVersions(theme.name);
      return {
        pinned: pinned[theme.name] !== undefined,
        updates:
          pinned[theme.name] === undefined ? [] : stored.filter((v) => semver.gt(v, current)),
        rollback: rollbackTarget(theme.name),
        previousVersions: stored.filter((v) => semver.lt(v, current)),
        activationRunsNewCode: pinned[theme.name] === undefined,
      };
    },
    async deletePreviousVersions(name, access) {
      const uploads = uploadsOrRefuse(access, "delete theme versions");
      const theme = uploadedTheme(name);
      return uploads.store.locked(theme.name, async () => {
        const current = currentVersion(theme.name);
        if (current === null) return { status: "deleted" as const, versions: [] };
        const versions = versionsToDelete(storedVersions(theme.name), current, new Set(), 0);
        const target = rollbackTarget(theme.name);
        if (access.confirm !== true) {
          return {
            status: "needsConfirmation" as const,
            versions,
            endsRollback: target !== null && versions.includes(target),
          };
        }
        for (const version of versions) {
          await uploads.store.remove("theme", theme.name, version);
          log.info(`The theme ${theme.name} ${version} was deleted by ${who(access.actor)}`);
        }
        const pin = pinned[theme.name];
        if (pin?.from != null && versions.includes(pin.from)) {
          pinned[theme.name] = { ...pin, from: null };
          await savePins();
        }
        return { status: "deleted" as const, versions };
      });
    },
    uploadsAllowed: () => options.uploads?.allowed === true,
    available: () => discovered,
    active: () => active,
    requested: () => requested,
    baseProblem: () => baseProblem,
    namedTemplates: (collection) =>
      Object.entries(active?.manifest.namedTemplates[collection] ?? {}).map(
        ([name, { label, translations }]) => ({ name, label, translations }),
      ),

    async start(name) {
      await switchTo(name, null);
    },

    // A theme is files the core reads (ADR 0058): a new version needs no restart.
    restartRequired: () => false,
    reload,

    effect: {
      async preview(value) {
        return value === requested
          ? null
          : { destructive: false, details: { theme: { from: requested, to: value } } };
      },
      async apply(value, { lockHeld, actor }) {
        const name = String(value);
        // Uploaded files never served are served only by whoever may install them (ADR 0044).
        const theme = find(name);
        if (
          actor !== undefined &&
          theme?.uploaded === true &&
          theme.name !== null &&
          pinned[theme.name] === undefined
        ) {
          const capabilities = options.uploads?.capabilities;
          if (capabilities === undefined) {
            throw new ForbiddenError("Uploads are not available on this site", "plugins:install");
          }
          capabilities.require(
            actor,
            "plugins:install",
            "activate an uploaded theme for the first time",
          );
        }
        const loaded = await tryLoad(name);
        // An import stores what it brings, with a notice; the admin is told at once.
        if (loaded.problem !== null && !lockHeld) {
          throw ValidationError.at(
            ["theme.active"],
            `${name} cannot be used: ${loaded.problem.field}: ${loaded.problem.message}`,
            "theme_unusable",
          );
        }
        prepared = { value: name, ...loaded };
      },
      async committed(value, { actor }) {
        const name = String(value);
        const before = { requested, active: active?.name ?? "none" };
        const loaded = prepared?.value === name ? prepared : null;
        prepared = null;
        const notices = await switchTo(name, loaded);
        if (active?.name === name) await pin(name);
        const after = active?.name ?? "none";
        // Idempotent: the same value again changes nothing and logs nothing.
        if (before.requested !== name || before.active !== after) {
          log.info(`Theme changed by ${who(actor)} from ${before.active} to ${after}`);
        }
        return notices
          .filter(
            (notice) => notice.subject === `theme:${name}` || notice.code === "theme_unavailable",
          )
          .map((notice) => notice.message);
      },
    },
  };
}
