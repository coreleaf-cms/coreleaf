import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyPluginTables,
  approvePluginPermissions,
  claimPluginNamespace,
  collectionRouteCount,
  countEntries,
  countJobs,
  countPluginSnapshotRows,
  type Database,
  deleteJobs,
  deletePluginSnapshot,
  deleteSetting,
  dropPluginTables,
  getPlugin,
  type InstalledPlugin,
  installPlugin,
  listPluginSnapshots,
  listPlugins,
  listSettings,
  type PluginRestoreLoss,
  type PluginSnapshot,
  type PluginTablesPreview,
  pluginTablesHistory,
  previewPluginTables,
  previewPluginTablesRemoval,
  previewPluginTablesRestore,
  restorePluginTables,
  sessionOf,
  setPluginStatus,
  snapshotAvailable,
  termRouteCount,
} from "@coreleaf/db";
import {
  definePlugin,
  type PluginAntispam,
  type PluginBlock,
  type PluginContext,
  type PluginDefinition,
  type PluginForm,
  type PluginHead,
  type PluginLogger,
  type PluginRoute,
  type PluginVisitorUser,
  type PluginWebhook,
} from "@coreleaf/plugin-kit";
import {
  type AdminSlot,
  adminModulePaths,
  blockNodeDefinition,
  blockType,
  type Capability,
  type ContentRegistry,
  type HeadDeclaration,
  headOverlap,
  isBuiltInCapability,
  pluginOfSettingKey,
  pluginSettingKey,
  RoutePatternSchema,
} from "@coreleaf/schema";
import {
  type Permission,
  type PluginManifest,
  PluginPermissionsSchema,
  unapprovedPermissions,
} from "@coreleaf/schema/manifests";
import semver from "semver";
import { type AccessOptions, type CapabilityRegistry, ForbiddenError } from "./access.ts";
import { countBlockUses } from "./block-uses.ts";
import type { ChangeEvents } from "./changes.ts";
import {
  type BlockCspSource,
  blockCspSources,
  cspSettingKeys,
  fetchHostSettingKeys,
} from "./csp-settings.ts";
import type { EntriesService } from "./entries.ts";
import { CmsError, ConflictError, NotFoundError } from "./errors.ts";
import { createPluginJobs, type RunningPluginJobs, syncRecurringJobs } from "./jobs.ts";
import type { MailService } from "./mail.ts";
import type { MediaService } from "./media.ts";
import { checkAdminModules } from "./package-check.ts";
import type { PackageStore } from "./package-store.ts";
import { versionsToDelete } from "./package-store.ts";
import { readPluginActivations, writePluginActivations } from "./plugin-activations.ts";
import {
  createPluginContext,
  PluginPermissionError,
  type PluginResponders,
} from "./plugin-context.ts";
import type { PluginDefinitionSet } from "./plugin-definitions.ts";
import { type DiscoveredPlugin, discoverPlugin, type PluginProblem } from "./plugin-discovery.ts";
import { createPluginSettings } from "./plugin-settings.ts";
import { type PluginUpdates, readPluginUpdates, writePluginUpdates } from "./plugin-updates.ts";
import { createRedirects, type RedirectTarget } from "./redirects.ts";
import type { ImportItem, PluginDefinitionsRegistry } from "./registry.ts";
import type { SettingsService } from "./settings.ts";
import {
  readSiteNotices,
  recordSiteNotices,
  type SiteNotice,
  siteNoticeSources,
} from "./site-notices.ts";

/** The source of the notice of what a bundled plugin was granted with the core (ADR 0045). */
const GRANTED_SOURCE = "granted:";

import { PLUGIN_ASSETS_PREFIX, readPackageAssets, type ThemeAssets } from "./theme-assets.ts";

/** How long a plugin's module may take to load, and its `activate` or `deactivate` to run. */
export const PLUGIN_TIMEOUT_MS = 10_000;
/** Messages of a plugin's failures are cut to this many characters and never carry a stack. */
const MESSAGE_LIMIT = 300;

/** A plugin that could not be loaded or activated: shown in System, the site boots (ADR 0033). */
export class PluginLoadError extends CmsError {
  readonly plugin: string;
  constructor(plugin: string, message: string) {
    super("plugin_failed", message);
    this.plugin = plugin;
  }
}

/** Plain text, cut, without a stack: a plugin's error may hold HTML or secrets. */
function plainMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > MESSAGE_LIMIT ? `${line.slice(0, MESSAGE_LIMIT - 1)}…` : line;
}

/** What the admin sees of a plugin (ADR 0033). */
export interface PluginState {
  name: string;
  source: string | null;
  bundled: boolean;
  /** Uploaded from the admin (ADR 0044). */
  uploaded: boolean;
  /** The version on disk; `null` when the package is gone. */
  version: string | null;
  /** The version recorded at install or at the last activation. */
  installedVersion: string | null;
  /** `available` when found on disk but never installed. */
  status: "available" | "inactive" | "active" | "uninstalled";
  /** Loaded in this process: active and not skipped by safe mode or a failure. */
  running: boolean;
  manifest: PluginManifest | null;
  /** Why the package cannot be used, from discovery. */
  problem: PluginProblem | null;
  /** The last failure to load or activate, in this process. */
  failure: string | null;
  /** Declared permissions the admin has not approved. */
  unapproved: Permission[];
  segment: string | null;
  /** Uploaded versions newer than the one in use, newest first: an update to each (ADR 0044). */
  updates: string[];
  /** The version its last update came from, while it is kept: a rollback returns to it. */
  rollback: string | null;
  /** Uploaded versions older than the one in use, newest first: what "Delete previous versions" deletes. */
  previousVersions: string[];
  /**
   * The copy taken when its data was deleted, while it is the last change of
   * its tables and the plugin is installed and not running: restoring it is
   * offered (ADR 0044).
   */
  /** `available`: false when the copy's file is gone, as after restoring a backup (ADR 0060). */
  restorable: { takenAt: string; version: string | null; available: boolean } | null;
  /**
   * What the admin cannot change: `required`, a bundled plugin the site needs
   * (never deactivated nor uninstalled); `config`, turned off in
   * `cms.config.ts` (never activated from the admin). `null` otherwise.
   */
  locked: "required" | "config" | null;
}

export type RestoreDataResult =
  /** The dry run: the rows the copy brings back, per table. Nothing changed yet. */
  | {
      status: "needsConfirmation";
      takenAt: string;
      version: string | null;
      tables: { table: string; rows: number }[];
    }
  | { status: "restored" };

export type RollbackResult =
  /** The dry run. Nothing changed yet. */
  | {
      status: "needsConfirmation";
      version: string;
      /**
       * `restore`: the update changed its tables and kept a copy, which comes
       * back; `lost` counts the rows written since, per table. `plan`: its
       * tables follow the previous declaration, with `preview`'s steps.
       */
      tables: "restore" | "plan";
      lost: PluginRestoreLoss[];
      preview: PluginTablesPreview | null;
      /** How its content types go back (ADR 0044). */
      definitions: ImportItem[];
    }
  | { status: "rolledBack"; version: string };

export type DeleteVersionsResult =
  | {
      status: "needsConfirmation";
      versions: string[];
      /** One of them is the last update's origin: the rollback goes with it. */
      endsRollback: boolean;
    }
  | { status: "deleted"; versions: string[] };

export type UpdateResult =
  /** The dry run: what confirming approves and changes. Nothing changed yet. */
  | {
      status: "needsConfirmation";
      version: string;
      /** Permissions the new version declares that were not approved. */
      permissions: Permission[];
      /** The new version's `plugin.json`: those permissions' scope. */
      manifest: PluginManifest;
      preview: PluginTablesPreview;
      /** How its content types change (ADR 0044). */
      definitions: ImportItem[];
    }
  | { status: "updated"; version: string };

/** A running plugin that writes some of the same keys in the head (ADR 0048). */
export interface HeadOverlap {
  plugin: string;
  label: PluginManifest["label"];
  /** What both write, as people read it: `description`, `og:*`, `JSON-LD`. */
  keys: string[];
}

export type ActivateResult =
  | { status: "active" }
  /** Running plugins write some of the same keys in the head: replace them, or keep both. */
  | { status: "headOverlap"; overlaps: HeadOverlap[] }
  | { status: "needsApproval"; permissions: Permission[] }
  | {
      status: "needsConfirmation";
      preview: PluginTablesPreview;
      /** How its content types change (ADR 0044). */
      definitions: ImportItem[];
    };

export type UninstallResult =
  | { status: "uninstalled" }
  | {
      status: "needsConfirmation";
      tables: { table: string; rows: number }[];
      /** Its stored settings and secrets, by key (ADR 0039). */
      settings: string[];
      /** Its queued jobs (ADR 0041). */
      jobs: number;
      /** Its redirect rules (ADR 0038). */
      redirects: number;
      /** Its content types' entries, kept: they are not deleted in this phase (ADR 0044). */
      content: { collection: string; entries: number }[];
    };

/** What an upload kept, and the plugin's state after it. */
export interface PluginUploadResult {
  /** `alreadyStored`: the same files were uploaded before under this version. */
  status: "stored" | "alreadyStored";
  version: string;
  plugin: PluginState;
}

/** Uploads from the admin (ADR 0044). */
export interface PluginUploads {
  store: PackageStore;
  /** `cms.config.ts` `plugins.allowUploads`. */
  allowed: boolean;
  /** The CMS's version, for `engines.cms` of what is uploaded. */
  coreVersion: string;
  /** Registers the settings a plugin discovered after the boot declares (ADR 0039). */
  registerSettings?: ((plugin: DiscoveredPlugin) => void) | undefined;
}

export interface PluginsOptions {
  database: Database;
  /** What `discoverPlugins` found. */
  discovered: readonly DiscoveredPlugin[];
  capabilities: CapabilityRegistry;
  entries: EntriesService;
  media: MediaService;
  /** Entries and media in the REST API's shape, for plugins' `content` and `media`. */
  respond: PluginResponders;
  /** The site's settings, where plugins' own are registered (ADR 0039). */
  settings: SettingsService;
  /** Uploads from the admin; without it, they are refused. */
  uploads?: PluginUploads | undefined;
  /** The site's mail, for `context.mail` (ADR 0059); without it, sending is refused. */
  mail?: MailService | undefined;
  /** `CMS_SAFE_MODE=1`: only the bundled plugins load (ADR 0033). */
  safeMode?: boolean | undefined;
  /**
   * Bundled plugins the site cannot be without (ADR 0045): active always,
   * never deactivated nor uninstalled, and one that cannot start stops the boot.
   */
  required?: ReadonlySet<string> | undefined;
  /** Plugins `cms.config.ts` turns off: never started, and the admin cannot activate them. */
  disabled?: ReadonlySet<string> | undefined;
  /**
   * `CMS_CONFIRM_DESTRUCTIVE` (ADR 0007): at boot, a plugin whose tables or
   * content types need a change that removes data or moves published URLs
   * gets it, instead of staying deactivated.
   */
  confirmDestructive?: boolean | undefined;
  timeoutMs?: number | undefined;
  /** SQLite: where copies of a plugin's tables go. */
  snapshotDirectory?: string | undefined;
  /** The server's log; a plugin's messages carry its name. */
  log?: ((level: "info" | "warn" | "error", message: string) => void) | undefined;
  /** Where installed plugins' blocks are registered as node types (ADR 0036). */
  content?: ContentRegistry | undefined;
  /** The schema registry's side of plugins' content types (ADR 0044). */
  definitions?: PluginDefinitionsRegistry | undefined;
  /**
   * After an activation, a deactivation or an uninstall: what pages show of
   * the plugin changed, so a page cache is emptied.
   */
  changed?: (() => void) | undefined;
  /** Drops pages by tag from the page cache: a plugin's `context.pages`. */
  invalidatePages?: ((tags: readonly string[]) => void) | undefined;
  /** The public path of a published entry, for plugins' `links` (`publicEntryPath`). */
  entryPath?: ((id: string) => Promise<string | null>) | undefined;
  /**
   * The site's changes: a saved entry or singleton recounts the uses of
   * deactivated plugins' blocks, for System (ADR 0036).
   */
  changes?: ChangeEvents | undefined;
}

/** A block's render, as `definePlugin` takes it. */
export type BlockRender = NonNullable<PluginBlock["fallback"]>;

/** A running plugin's admin code (ADR 0037): where each module is served. */
export interface RunningPluginAdmin {
  name: string;
  label: PluginManifest["label"];
  pages: { name: string; label: PluginManifest["label"]; capability: Capability; url: string }[];
  slots: { slot: AdminSlot; url: string; collections?: string[] }[];
  /** By node type, `<namespace>/<block>`. */
  blockEditors: Record<string, string>;
}

/** A visitor dimension of a running plugin (ADR 0042), for the public pipeline. */
export interface RunningVisitorDimension {
  plugin: string;
  /** `<namespace>:<name>`. */
  name: string;
  values: readonly string[];
  anonymous: string;
  resolve(user: PluginVisitorUser): string | Promise<string>;
}

/** A running plugin's block with a load phase (ADR 0036), for the public pipeline. */
export interface RunningBlockLoader {
  plugin: string;
  load: NonNullable<PluginBlock["load"]>;
  context: PluginContext;
}

/** What a block of a plugin that is not running renders: nothing (ADR 0036). */
const HIDDEN_BLOCK: BlockRender = () => null;

/**
 * A block with a load phase: its render with what it loaded, or its neutral
 * fallback (nothing by default) when the data is missing (ADR 0036).
 */
function loaded(block: PluginBlock): BlockRender {
  return (props) => {
    const state = props.context.blockData?.(props.node) ?? { status: "missing" };
    if (state.status === "loaded") {
      return block.render({
        ...props,
        data: state.data,
        ...(state.appearance !== undefined && { appearance: state.appearance }),
      });
    }
    return block.fallback === undefined ? null : block.fallback(props);
  };
}

/** The dry run of a deactivation (ADR 0036, ADR 0044). */
export interface DeactivationPlan {
  /** Entries that use its blocks: they will not show. */
  blockUses: number;
  /** Its collections and taxonomies, with the paths they hold: not served while it is off. */
  routes: { kind: "collection" | "taxonomy"; slug: string; paths: number }[];
}

export interface Plugins {
  readonly safeMode: boolean;
  list(options: AccessOptions): Promise<PluginState[]>;
  /** Records the plugin; nothing of it runs (ADR 0033). */
  install(name: string, options: AccessOptions): Promise<PluginState>;
  /**
   * Reads, checks and keeps a plugin uploaded as a zip (ADR 0044), with
   * `plugins:install`; nothing of it runs. A plugin not installed starts
   * using the uploaded version; an installed one keeps its own until updated.
   */
  /**
   * Moves an uploaded plugin to another uploaded version without a restart
   * (ADR 0044). Without `confirm`, a dry run: its new permissions and its
   * tables' steps. Confirming approves them. A running plugin: the new
   * module is imported and checked first, then the old one stops, the
   * tables change (copied first when they do), the new one starts and the
   * page cache empties; when the tables or `activate` fail, the copy is
   * restored and the old version runs again.
   */
  update(
    name: string,
    version: string,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<UpdateResult>;
  /**
   * Returns an uploaded plugin to the version its last update came from
   * (ADR 0044), without a restart. Without `confirm`, a dry run. When the
   * update changed its tables and kept a copy, the copy is restored, losing
   * the rows written since (counted first); otherwise its tables follow the
   * previous declaration. Content is never touched.
   */
  rollback(
    name: string,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<RollbackResult>;
  /**
   * Brings back the data deleted with an uninstall, from the copy taken then
   * (ADR 0044): only its tables; its settings, jobs and redirect rules were
   * not copied. Needs the plugin installed and not running.
   */
  restoreData(
    name: string,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<RestoreDataResult>;
  /** Deletes the uploaded versions older than the one in use, but those still in memory. */
  deletePreviousVersions(
    name: string,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<DeleteVersionsResult>;
  upload(
    body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
    declaredLength: number | null,
    options: AccessOptions,
  ): Promise<PluginUploadResult>;
  /** Approves every permission the manifest declares (ADR 0034). */
  approve(name: string, options: AccessOptions): Promise<PluginState>;
  /**
   * Imports the module, applies the table plan (destructive steps need
   * `confirm`) and runs `activate`. A failure leaves it deactivated.
   */
  activate(
    name: string,
    options: AccessOptions & {
      confirm?: boolean | undefined;
      /**
       * When running plugins write some of the same keys in the head (ADR 0048):
       * `replace` deactivates them first, `keep` keeps both, and this one wins.
       */
      overlap?: "replace" | "keep" | undefined;
    },
  ): Promise<ActivateResult>;
  /** Runs `deactivate` and stops the plugin; its data stays. */
  deactivate(name: string, options: AccessOptions): Promise<PluginState>;
  /** Keeps the data unless `deleteData`, which needs `confirm` after its dry run. */
  uninstall(
    name: string,
    options: AccessOptions & {
      deleteData?: boolean | undefined;
      confirm?: boolean | undefined;
    },
  ): Promise<UninstallResult>;
  /**
   * Loads the active plugins at boot (ADR 0033): one that fails is left
   * deactivated with its failure, and the others load. In safe mode only the
   * bundled ones load; the others stay active, to load after safe mode.
   */
  boot(): Promise<void>;
  /** The copies of plugins' tables kept (ADR 0035, ADR 0044), newest first. */
  snapshots(options: AccessOptions): Promise<PluginSnapshot[]>;
  /** Deletes a copy by hand. */
  deleteSnapshot(id: string, options: AccessOptions): Promise<void>;
  /** Runs `deactivate` of every running plugin, at shutdown. */
  stop(): Promise<void>;
  /**
   * The render of every installed plugin's block type: its plugin's when it
   * runs, nothing otherwise (ADR 0036). Read per page: it follows activations.
   */
  blockRenders(): Readonly<Record<string, BlockRender>>;
  /** The admin code of the running plugins (ADR 0037), with the URLs of its modules. */
  runningAdmin(): readonly RunningPluginAdmin[];
  /** The visitor dimensions of the running plugins (ADR 0042), with their resolvers. */
  runningDimensions(): readonly RunningVisitorDimension[];
  /** The running plugins' blocks with a `load`, by node type (ADR 0036). */
  blockLoaders(): ReadonlyMap<string, RunningBlockLoader>;
  /** The block types an installed plugin registered. */
  blockTypes(name: string): readonly string[];
  /** The files of the running plugins: block styles and island scripts. */
  runningAssets(): readonly RunningPluginAssets[];
  /**
   * Whether a block of a discovered plugin, running or not, takes origins
   * from this setting (ADR 0049): its value must then be an https address.
   */
  cspSettingBound(key: string): boolean;
  /** Whether a setting is the host of a plugin's `http:fetch` (ADR 0034). */
  fetchHostSettingBound(key: string): boolean;
  /**
   * The API routes of the running plugins (ADR 0038), with the context each
   * handler receives. Read per request: it follows activations.
   */
  runningRoutes(): readonly RunningPluginRoutes[];
  /**
   * Where a path no route nor slug history holds goes, by the running
   * plugins' redirect rules (ADR 0038); `null` for none. From memory.
   */
  redirect(path: string): RedirectTarget | null;
  /** The jobs of the running plugins (ADR 0041), for the runner. */
  runningJobs(): readonly RunningPluginJobs[];
  /**
   * The dry run of a deactivation: how many entries use the plugin's blocks,
   * which will not show while it is deactivated (ADR 0036).
   */
  /**
   * The dry run of a deactivation: entries that use its blocks, and the
   * paths of its content types, which stop being served (ADR 0036, ADR 0044).
   */
  deactivationPlan(name: string, access: AccessOptions): Promise<DeactivationPlan>;
  /** The blocks of every installed plugin, running or not: what documents may hold. */
  installedBlocks(): readonly InstalledPluginBlocks[];
  /** Resolves once no recount of hidden blocks runs: for shutdown and tests. */
  settled(): Promise<void>;
}

interface Running {
  definition: PluginDefinition;
  context: PluginContext;
  /** Stops following its settings' changes. */
  close(): void;
  manifest: PluginManifest;
  /** Its files, read at activation (ADR 0036). */
  assets: ThemeAssets;
}

/** A running plugin's API routes, and the context its handlers receive. */
export interface RunningPluginRoutes {
  name: string;
  routes: readonly PluginRoute[];
  /** Its incoming webhooks (ADR 0040). */
  webhooks: readonly PluginWebhook[];
  /** Its public forms (ADR 0040). */
  forms: readonly PluginForm[];
  /** Its antispam hook, run for every plugin's public form (ADR 0040). */
  antispam: PluginAntispam | null;
  /** What it adds to public pages' head (ADR 0038). */
  head: PluginHead | null;
  /** What it declares it writes there (ADR 0048): the render leaves out the rest. */
  headDeclaration: HeadDeclaration | null;
  /** When an admin last activated it, in ms; 0 without one. The latest wins a shared key. */
  activatedAt: number;
  context: PluginContext;
}

/** The blocks of an installed plugin, for the editor (ADR 0036). */
export interface InstalledPluginBlocks {
  readonly plugin: string;
  readonly label: PluginManifest["label"];
  /** Loaded in this process: its blocks render, and the editor offers them. */
  readonly running: boolean;
  readonly namespace: string;
  readonly blocks: PluginManifest["blocks"];
}

/** A running plugin's files, for the public site (ADR 0036). */
export interface RunningPluginAssets {
  readonly name: string;
  readonly namespace: string | null;
  /** As `plugin.json` lists them, with what uses each. */
  readonly listed: PluginManifest["assets"];
  readonly assets: ThemeAssets;
  /** The origins its blocks' pages need, from its settings (ADR 0049). */
  readonly csp: readonly BlockCspSource[];
}

async function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms / 1000} s`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function createPlugins(options: PluginsOptions): Plugins {
  const { database, capabilities } = options;
  const safeMode = options.safeMode === true;
  const required = options.required ?? new Set<string>();
  const disabled = options.disabled ?? new Set<string>();
  const confirmDestructive = options.confirmDestructive === true;
  const refuseRequired = (name: string, action: string) => {
    if (required.has(name)) {
      throw new ConflictError(`The plugin "${name}" cannot be ${action}: the site needs it`);
    }
  };
  const timeoutMs = options.timeoutMs ?? PLUGIN_TIMEOUT_MS;
  const log = options.log ?? ((level, message) => console[level](message));
  const running = new Map<string, Running>();
  const redirects = createRedirects({ database });
  const failures = new Map<string, string>();
  const discovered = new Map(
    options.discovered.flatMap((plugin) => (plugin.name === null ? [] : [[plugin.name, plugin]])),
  );
  /**
   * A plugin's content types as it declares them; a URL pattern that follows
   * one of its settings starts as the setting's value (ADR 0047).
   */
  const definitionSet = async (
    name: string,
    manifest: PluginManifest,
  ): Promise<PluginDefinitionSet> => ({
    collections: await Promise.all(
      manifest.collections.map(async (collection) => {
        const { routing } = collection;
        if (routing === undefined || routing === false || routing.setting === undefined) {
          return collection;
        }
        const value = await options.settings
          .value(pluginSettingKey(name, routing.setting))
          .catch(() => undefined);
        const pattern = RoutePatternSchema.safeParse(value);
        return pattern.success
          ? { ...collection, routing: { ...routing, pattern: pattern.data } }
          : collection;
      }),
    ),
    taxonomies: manifest.taxonomies,
    singletons: manifest.singletons,
  });
  const declaresContent = (manifest: PluginManifest) =>
    manifest.collections.length + manifest.taxonomies.length + manifest.singletons.length > 0;

  /** The registry's side, when the plugin has content types now or had them. */
  function definitionsFor(
    name: string,
    manifest: PluginManifest,
  ): PluginDefinitionsRegistry | null {
    const definitions = options.definitions;
    if (definitions === undefined) {
      if (declaresContent(manifest)) {
        throw new ConflictError(
          `The plugin "${name}" declares content types: this server cannot hold them`,
        );
      }
      return null;
    }
    return declaresContent(manifest) || definitions.owned(name).length > 0 ? definitions : null;
  }

  /** The dry run of its content types, refused when a step cannot be taken. */
  async function planDefinitions(
    definitions: PluginDefinitionsRegistry | null,
    name: string,
    manifest: PluginManifest,
  ): Promise<ImportItem[]> {
    if (definitions === null) return [];
    const items = await definitions.plan(name, await definitionSet(name, manifest), "contract");
    const problems = items.flatMap((item) =>
      item.problems.map((problem) => `${item.kind} "${item.slug}": ${problem}`),
    );
    if (problems.length > 0) {
      throw new ConflictError(
        `The content types of ${name} ${manifest.version} cannot change: ${problems.join("; ")}`,
      );
    }
    return items;
  }

  const destructiveDefinitions = (items: readonly ImportItem[]) =>
    items.some((item) => item.action !== "unchanged" && item.destructive);

  /**
   * The contract phase, once the code runs (ADR 0044): it was confirmed
   * before. A failure leaves the plugin running with what it had, and says so.
   */
  async function contract(
    definitions: PluginDefinitionsRegistry | null,
    name: string,
    manifest: PluginManifest,
  ): Promise<void> {
    if (definitions === null) return;
    try {
      await definitions.apply(name, await definitionSet(name, manifest), "contract", {
        confirm: true,
      });
    } catch (error) {
      const message = `The content types of "${name}" kept what ${manifest.version} removes: ${plainMessage(error)}`;
      await failed(name, message);
      log("error", message);
    }
  }

  /** Undoes an expand phase after the code failed: only additions, so nothing from before is lost. */
  async function undoExpand(
    definitions: PluginDefinitionsRegistry | null,
    name: string,
    before: PluginDefinitionSet | null,
  ): Promise<void> {
    if (definitions === null || before === null) return;
    try {
      await definitions.apply(name, before, "contract", { confirm: true });
    } catch (error) {
      log(
        "error",
        `The content types "${name}" added could not be taken back: ${plainMessage(error)}`,
      );
    }
  }

  /** Plugins whose module was imported in this process: an update leaves the old one in memory. */
  const imported = new Map<string, Set<string>>();
  /** The last update of each uploaded plugin, as stored: read at boot, written through. */
  let lastUpdates: PluginUpdates = {};
  /** When an admin last activated each plugin (ADR 0048). */
  let activations = new Map<string, number>();

  /** Running plugins, other than `name`, that write some of its head's keys. */
  function headOverlapsOf(name: string, declaration: HeadDeclaration | undefined): HeadOverlap[] {
    if (declaration === undefined) return [];
    const out: HeadOverlap[] = [];
    for (const [other, instance] of running) {
      const theirs = instance.manifest.head;
      if (other === name || theirs === undefined) continue;
      const keys = headOverlap(declaration, theirs);
      if (keys.length > 0) out.push({ plugin: other, label: instance.manifest.label, keys });
    }
    return out;
  }

  /** Says in System which running plugins write the same keys, and which wins (ADR 0048). */
  async function headNotices(): Promise<void> {
    const notices: SiteNotice[] = [];
    const names = [...running.keys()].sort();
    for (const [index, name] of names.entries()) {
      for (const overlap of headOverlapsOf(name, running.get(name)?.manifest.head)) {
        if (names.indexOf(overlap.plugin) < index) continue;
        const winner =
          (activations.get(overlap.plugin) ?? 0) > (activations.get(name) ?? 0)
            ? overlap.plugin
            : name;
        notices.push({
          code: "plugin_head_overlap",
          subject: `${name},${overlap.plugin}`,
          message: `${name} and ${overlap.plugin} both write ${overlap.keys.join(", ")} in the head of public pages: ${winner}, activated last, wins`,
        });
      }
    }
    await recordSiteNotices(sessionOf(database), "head-overlaps", notices);
  }
  /** Plugins updated in this process: a restart frees their previous module. */
  const restart = new Set<string>();
  /** The block types each installed plugin registered, by plugin. */
  const registered = new Map<string, string[]>();

  function unregisterBlocks(name: string): void {
    for (const type of registered.get(name) ?? []) options.content?.unregisterNode(type);
    registered.delete(name);
  }

  /**
   * Fixes the plugin's namespace and registers its blocks from its manifest,
   * so documents using them are validated and kept without its code: active
   * or not (ADR 0036). Refused when another package holds the namespace, or
   * when an update changes it.
   */
  async function registerBlocks(name: string, manifest: PluginManifest): Promise<void> {
    const { namespace } = manifest;
    if (namespace !== undefined) {
      const claim = await claimPluginNamespace(database, name, namespace);
      if (claim.status === "taken") {
        throw new ConflictError(
          `The namespace "${namespace}" of its blocks is used by the plugin "${claim.by}"`,
        );
      }
      if (claim.status === "fixed") {
        throw new ConflictError(
          `plugin.json: namespace: it was "${claim.namespace}" and cannot change, or documents lose its blocks`,
        );
      }
    }
    unregisterBlocks(name);
    if (namespace === undefined || options.content === undefined) return;
    const types: string[] = [];
    for (const [block, declaration] of Object.entries(manifest.blocks)) {
      options.content.registerNode(blockNodeDefinition(namespace, block, declaration));
      types.push(blockType(namespace, block));
    }
    registered.set(name, types);
  }

  /** The module must give a render for each block of `plugin.json`, and no other. */
  function checkBlocks(manifest: PluginManifest, definition: PluginDefinition): void {
    const declared = Object.keys(manifest.blocks).sort();
    const given = Object.keys(definition.blocks ?? {}).sort();
    const missing = declared.filter((block) => !given.includes(block));
    const extra = given.filter((block) => !declared.includes(block));
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(
        [
          missing.length > 0 && `no render for ${missing.join(", ")}`,
          extra.length > 0 &&
            `renders for blocks plugin.json does not declare: ${extra.join(", ")}`,
        ]
          .filter(Boolean)
          .join("; "),
      );
    }
  }

  /** The visitor dimensions of the module and of `plugin.json` are the same (ADR 0042). */
  /**
   * A route that needs a capability needs one of the core's, or one the
   * plugin declares in `plugin.json` (ADR 0009): no other name exists.
   */
  function checkRouteCapabilities(manifest: PluginManifest, definition: PluginDefinition): void {
    const own = new Set(manifest.capabilities.map((capability) => capability.name));
    for (const route of definition.routes ?? []) {
      if (typeof route.access !== "object") continue;
      const { capability } = route.access;
      if (isBuiltInCapability(capability) || own.has(capability)) continue;
      throw new Error(
        `The route ${route.method} ${route.path} needs "${capability}": declare it in plugin.json capabilities`,
      );
    }
  }

  function checkDimensions(manifest: PluginManifest, definition: PluginDefinition): void {
    const declared = Object.keys(manifest.visitor).sort();
    const given = Object.keys(definition.visitor ?? {}).sort();
    const missing = declared.filter((name) => !given.includes(name));
    const extra = given.filter((name) => !declared.includes(name));
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(
        [
          missing.length > 0 && `no resolver for ${missing.join(", ")}`,
          extra.length > 0 &&
            `resolvers for dimensions plugin.json does not declare: ${extra.join(", ")}`,
        ]
          .filter(Boolean)
          .join("; "),
      );
    }
  }

  /** Installed plugins that do not run and have blocks: what pages do not show. */
  async function hiddenBlockTypes(): Promise<Map<string, Set<string>>> {
    const hidden = new Map<string, Set<string>>();
    for (const record of await listPlugins(database)) {
      const types = registered.get(record.name);
      if (record.status !== "inactive" || types === undefined || types.length === 0) continue;
      hidden.set(record.name, new Set(types));
    }
    return hidden;
  }

  /** Records, or clears with 0, the notice of a deactivated plugin's blocks in use. */
  async function recordHidden(name: string, count: number): Promise<void> {
    const subject = `plugin:${name}`;
    await recordSiteNotices(
      sessionOf(database),
      `plugin-blocks:${name}`,
      count === 0
        ? []
        : [
            {
              code: "plugin_blocks_hidden",
              subject,
              message: `${name}: its blocks are used in ${count} ${count === 1 ? "entry" : "entries"}; they are not shown while it is deactivated`,
              count,
            },
          ],
    );
  }

  async function recountHidden(only?: ReadonlySet<string>): Promise<void> {
    const hidden = await hiddenBlockTypes();
    if (only !== undefined)
      for (const name of hidden.keys()) if (!only.has(name)) hidden.delete(name);
    for (const [name, count] of await countBlockUses(database, hidden)) {
      await recordHidden(name, count);
    }
  }

  // A save recounts, after the save, once at a time: saves during a walk ask for one more.
  let recounting: Promise<void> | null = null;
  let recountAgain = false;
  function scheduleRecount(): void {
    if (recounting !== null) {
      recountAgain = true;
      return;
    }
    recounting = (async () => {
      do {
        recountAgain = false;
        if ([...registered.values()].every((types) => types.length === 0)) return;
        await recountHidden();
      } while (recountAgain);
    })()
      .catch((error: unknown) =>
        log(
          "error",
          `The uses of deactivated plugins' blocks were not counted: ${plainMessage(error)}`,
        ),
      )
      .finally(() => {
        recounting = null;
      });
  }
  options.changes?.listen((name) => {
    if (name === "entries:changed" || name === "singleton:changed") scheduleRecount();
  });

  /** Records or clears a plugin's failure: in this process, and as a notice of System. */
  async function failed(name: string, message: string | null): Promise<void> {
    if (message === null) failures.delete(name);
    else failures.set(name, message);
    const subject = `plugin:${name}`;
    await recordSiteNotices(
      sessionOf(database),
      subject,
      message === null ? [] : [{ code: "plugin_failed", subject, message: `${name}: ${message}` }],
    );
  }

  const manage = ({ actor }: AccessOptions) =>
    capabilities.require(actor, "plugins:manage", "manage plugins");

  function usable(name: string): Usable {
    const plugin = discovered.get(name);
    if (plugin === undefined) throw new NotFoundError(`No plugin "${name}" on disk`);
    if (plugin.problem !== null || plugin.manifest === null || plugin.root === null) {
      throw new ConflictError(
        `The plugin "${name}" cannot be used: ${plugin.problem?.message ?? "it was not read"}`,
      );
    }
    return plugin as DiscoveredPlugin & { manifest: PluginManifest; root: string };
  }

  async function recorded(name: string): Promise<InstalledPlugin> {
    const plugin = await getPlugin(database, name);
    if (plugin === null || plugin.status === "uninstalled") {
      throw new ConflictError(`The plugin "${name}" is not installed`);
    }
    return plugin;
  }

  function approvedOf(plugin: InstalledPlugin) {
    const parsed = PluginPermissionsSchema.safeParse(plugin.approvedPermissions);
    return plugin.approvedPermissions === null || !parsed.success ? null : parsed.data;
  }

  /** Copies of deleted data, by plugin, as `list` last read them. */
  const deletedCopies = new Map<
    string,
    { id: string; takenAt: string; version: string | null; available: boolean }
  >();

  /** The copy taken when its data was deleted, when that is the last change of its tables. */
  async function deletedCopy(name: string) {
    const [newest] = await pluginTablesHistory(database, name);
    const copy =
      newest?.kind === "drop" && newest.snapshot !== null
        ? {
            id: newest.id,
            takenAt: newest.appliedAt,
            version: newest.fromVersion,
            // A restored backup brings no copy back (ADR 0060): the admin says so.
            available: snapshotAvailable(newest.snapshot),
          }
        : null;
    if (copy === null) deletedCopies.delete(name);
    else deletedCopies.set(name, copy);
    return copy;
  }

  function state(name: string, record: InstalledPlugin | null): PluginState {
    const found = discovered.get(name) ?? null;
    const manifest = found?.manifest ?? null;
    return {
      name,
      source: found?.source ?? null,
      bundled: found?.bundled ?? false,
      uploaded: found?.uploaded ?? false,
      version: found?.version ?? null,
      installedVersion: record?.version ?? null,
      status: record?.status ?? "available",
      running: running.has(name),
      manifest,
      problem: found?.problem ?? null,
      failure: failures.get(name) ?? null,
      unapproved:
        manifest === null || record === null
          ? []
          : unapprovedPermissions(approvedOf(record), manifest.permissions),
      segment: record?.segment ?? null,
      locked: required.has(name) ? "required" : disabled.has(name) ? "config" : null,
      updates: storedVersions(name).filter((item) => semver.gt(item, found?.version ?? item)),
      rollback: rollbackTarget(name),
      previousVersions: storedVersions(name).filter((item) =>
        semver.lt(item, found?.version ?? item),
      ),
      restorable: (() => {
        const copy = deletedCopies.get(name);
        return copy === undefined || record?.status !== "inactive" || running.has(name)
          ? null
          : { takenAt: copy.takenAt, version: copy.version, available: copy.available };
      })(),
    };
  }

  function pluginLogger(name: string): PluginLogger {
    const write =
      (level: "info" | "warn" | "error") => (message: string, details?: Record<string, unknown>) =>
        log(
          level,
          `[plugin ${name}] ${message}${details === undefined ? "" : ` ${JSON.stringify(details)}`}`,
        );
    return { info: write("info"), warn: write("warn"), error: write("error") };
  }

  async function importDefinition(
    plugin: DiscoveredPlugin & { manifest: PluginManifest; root: string },
  ): Promise<PluginDefinition> {
    if (plugin.name !== null) {
      const versions = imported.get(plugin.name) ?? new Set<string>();
      versions.add(plugin.manifest.version);
      imported.set(plugin.name, versions);
    }
    const url = pathToFileURL(join(plugin.root, plugin.manifest.entry));
    // The version in the URL loads a new version from a new module (ADR 0044).
    url.searchParams.set("v", plugin.manifest.version);
    const loaded = await withTimeout(
      import(url.href) as Promise<{ default?: unknown }>,
      timeoutMs,
      "The module",
    );
    try {
      return definePlugin((loaded.default ?? null) as PluginDefinition);
    } catch {
      throw new Error("The module's default export is not definePlugin(...)");
    }
  }

  type Usable = DiscoveredPlugin & { manifest: PluginManifest; root: string };

  /** What a plugin's module needs before it runs: imported and checked, its files read. */
  interface Prepared {
    plugin: Usable;
    definition: PluginDefinition;
    assets: ThemeAssets;
  }

  /** A step of loading a plugin that failed: what it was doing, and why. */
  class PhaseError extends Error {
    readonly phase: string;
    constructor(phase: string, cause: unknown) {
      super(`${phase}: ${plainMessage(cause)}`, { cause });
      this.phase = phase;
    }
  }

  /**
   * Imports the module, without any context, and checks it against its
   * `plugin.json`: a module that does not load, or does not match, runs
   * nothing and changes nothing (ADR 0033, ADR 0044).
   */
  async function prepare(name: string, plugin: Usable, segment: string): Promise<Prepared> {
    let phase = "The module failed to load";
    try {
      const definition = await importDefinition(plugin);
      phase = "Its blocks do not match plugin.json";
      checkBlocks(plugin.manifest, definition);
      phase = "Its visitor dimensions need the cache:visitor permission";
      if (
        Object.keys(definition.visitor ?? {}).length > 0 &&
        plugin.manifest.permissions["cache:visitor"] === undefined
      ) {
        throw new PluginPermissionError(name, "cache:visitor");
      }
      phase = "Its visitor dimensions do not match plugin.json";
      checkDimensions(plugin.manifest, definition);
      phase = "Its routes need the api:routes permission";
      if (
        (definition.routes?.length ?? 0) > 0 &&
        plugin.manifest.permissions["api:routes"] === undefined
      ) {
        throw new PluginPermissionError(name, "api:routes");
      }
      phase = "Its routes need capabilities it does not declare";
      checkRouteCapabilities(plugin.manifest, definition);
      phase = "Its head needs the render:head permission";
      if (
        definition.head !== undefined &&
        plugin.manifest.permissions["render:head"] === undefined
      ) {
        throw new PluginPermissionError(name, "render:head");
      }
      phase = "Its public forms need the forms:public permission";
      if (
        ((definition.forms?.length ?? 0) > 0 || definition.antispam !== undefined) &&
        plugin.manifest.permissions["forms:public"] === undefined
      ) {
        throw new PluginPermissionError(name, "forms:public");
      }
      phase = "Its webhooks need the webhooks:incoming permission";
      if (
        (definition.webhooks?.length ?? 0) > 0 &&
        plugin.manifest.permissions["webhooks:incoming"] === undefined
      ) {
        throw new PluginPermissionError(name, "webhooks:incoming");
      }
      phase = "Its jobs need the jobs permission";
      if (
        Object.keys(definition.jobs ?? {}).length > 0 &&
        plugin.manifest.permissions.jobs === undefined
      ) {
        throw new PluginPermissionError(name, "jobs");
      }
      phase = "Its files could not be read";
      const assets = readPackageAssets({
        base: `${PLUGIN_ASSETS_PREFIX}${segment}`,
        root: plugin.root,
        paths: [
          ...plugin.manifest.assets.map((asset) => asset.path),
          ...(plugin.manifest.admin === undefined ? [] : adminModulePaths(plugin.manifest.admin)),
        ],
        file: "plugin.json",
        owner: "plugin",
      });
      return { plugin, definition, assets };
    } catch (error) {
      throw new PhaseError(phase, error);
    }
  }

  /** Its context, its jobs and `activate`: the plugin runs. Its tables are applied before. */
  async function launch(name: string, prepared: Prepared, segment: string): Promise<void> {
    let phase = "Its content types cannot be served";
    try {
      options.definitions?.checkRunnable(name);
      phase = "Its activate failed";
      const settings = await createPluginSettings({
        plugin: name,
        manifest: prepared.plugin.manifest,
        settings: options.settings,
        changes: options.changes,
      });
      const context = createPluginContext({
        plugin: { name, version: prepared.plugin.manifest.version, segment: segment },
        permissions: prepared.plugin.manifest.permissions,
        tables: prepared.plugin.manifest.tables,
        database,
        entries: options.entries,
        media: options.media,
        respond: options.respond,
        settings: settings.settings,
        jobs: createPluginJobs({ database, plugin: name, definitions: prepared.definition.jobs }),
        ...(options.mail !== undefined && { mail: options.mail.forPlugin(name) }),
        redirects: redirects.forPlugin(name),
        pages: {
          invalidate: (...tags) =>
            options.invalidatePages?.(tags.map((tag) => `plugin:${name}:${tag}`)),
        },
        ...(options.entryPath !== undefined && { entryPath: options.entryPath }),
        logger: pluginLogger(name),
      });
      try {
        phase = "Its jobs could not be scheduled";
        await syncRecurringJobs(database, name, prepared.definition.jobs);
        phase = "Its activate failed";
        if (prepared.definition.activate !== undefined) {
          await withTimeout(
            Promise.resolve(prepared.definition.activate(context)),
            timeoutMs,
            "activate",
          );
        }
      } catch (error) {
        settings.close();
        throw error;
      }
      // Its own capabilities exist while it runs (ADR 0009): held by the admin only.
      phase = "Its capabilities could not be registered";
      try {
        for (const capability of prepared.plugin.manifest.capabilities) {
          capabilities.register(
            { name: capability.name, description: capability.label.label },
            name,
          );
        }
      } catch (error) {
        capabilities.unregister(name);
        settings.close();
        throw error;
      }
      running.set(name, {
        definition: prepared.definition,
        context,
        close: settings.close,
        manifest: prepared.plugin.manifest,
        assets: prepared.assets,
      });
      options.definitions?.setRunning(name, true);
      await headNotices();
    } catch (error) {
      throw error instanceof PhaseError ? error : new PhaseError(phase, error);
    }
  }

  /** Records why a plugin was left deactivated, and says it; the error for the caller. */
  async function leftDeactivated(name: string, error: unknown): Promise<PluginLoadError> {
    const message = error instanceof PhaseError ? error.message : plainMessage(error);
    await failed(name, message);
    await setPluginStatus(database, name, "inactive");
    const cause = error instanceof PhaseError ? error.cause : error;
    // The stack goes to the server's log only.
    log(
      "error",
      `The plugin "${name}" was left deactivated: ${message}${cause instanceof Error && cause.stack !== undefined ? `\n${cause.stack}` : ""}`,
    );
    return new PluginLoadError(name, `The plugin "${name}" failed to activate. ${message}`);
  }

  /** Imports, migrates and activates; the caller has checked the actor. */
  async function start(name: string, confirm: boolean): Promise<ActivateResult> {
    const plugin = usable(name);
    const record = await recorded(name);
    const unapproved = unapprovedPermissions(approvedOf(record), plugin.manifest.permissions);
    if (unapproved.length > 0) return { status: "needsApproval", permissions: unapproved };
    if (running.has(name)) return { status: "active" };
    // An update may declare blocks, or change them: before any of its code runs.
    await registerBlocks(name, plugin.manifest);
    // 1. The module, without the database: no context exists yet.
    // 2. The tables. 3. `activate`, with the context (ADR 0033).
    try {
      const prepared = await prepare(name, plugin, record.segment);
      const definitions = definitionsFor(name, plugin.manifest);
      let items: ImportItem[];
      try {
        items = await planDefinitions(definitions, name, plugin.manifest);
      } catch (error) {
        throw new PhaseError("Its content types cannot change", error);
      }
      let preview: PluginTablesPreview;
      try {
        preview = await previewPluginTables(database, name, {
          version: plugin.manifest.version,
          tables: plugin.manifest.tables,
        });
        if (!preview.applicable) throw new Error(preview.problems.join("; "));
      } catch (error) {
        throw new PhaseError("Its tables could not be migrated", error);
      }
      if ((preview.destructive || destructiveDefinitions(items)) && !confirm) {
        return { status: "needsConfirmation", preview, definitions: items };
      }
      try {
        await applyPluginTables(database, preview, {
          confirm,
          snapshotDirectory: options.snapshotDirectory,
        });
      } catch (error) {
        throw new PhaseError("Its tables could not be migrated", error);
      }
      // What it adds, before its code runs; what it removes, once it runs (ADR 0044).
      const before = definitions?.current(name) ?? null;
      try {
        await definitions?.apply(name, await definitionSet(name, plugin.manifest), "expand", {
          confirm: false,
        });
      } catch (error) {
        throw new PhaseError("Its content types could not be created", error);
      }
      try {
        await launch(name, prepared, record.segment);
      } catch (error) {
        await undoExpand(definitions, name, before);
        throw error;
      }
      await contract(definitions, name, plugin.manifest);
      await failed(name, null);
      await recordHidden(name, 0);
      await setPluginStatus(database, name, "active");
      options.changed?.();
      return { status: "active" };
    } catch (error) {
      throw await leftDeactivated(name, error);
    }
  }

  /**
   * After a failed update: the new version stops, the tables go back to the
   * copy (or to the previous declaration when nothing was copied), and the
   * previous version, still in memory, runs again.
   */
  async function rollBack(
    name: string,
    previous: Prepared,
    record: InstalledPlugin,
    migration: string | null | undefined,
    definitions: { registry: PluginDefinitionsRegistry; before: PluginDefinitionSet } | null,
  ): Promise<void> {
    await halt(name);
    // Only additions were made: taking them back loses nothing from before (ADR 0044).
    if (definitions !== null) await undoExpand(definitions.registry, name, definitions.before);
    try {
      if (typeof migration === "string") {
        await restorePluginTables(database, migration);
      } else if (migration === null) {
        const back = await previewPluginTables(database, name, {
          version: previous.plugin.manifest.version,
          tables: previous.plugin.manifest.tables,
        });
        await applyPluginTables(database, back, { confirm: true });
      }
      discovered.set(name, previous.plugin);
      options.uploads?.registerSettings?.(previous.plugin);
      await registerBlocks(name, previous.plugin.manifest);
      const approved = approvedOf(record);
      if (approved !== null) await approvePluginPermissions(database, name, approved);
      await launch(name, previous, record.segment);
      options.changed?.();
    } catch (error) {
      throw await leftDeactivated(name, error);
    }
  }

  /**
   * The new permissions of an active bundled plugin are granted with the core's
   * update, which is the admin's act: a bundled plugin ships with the core, and
   * waiting for an approval would leave it off (ADR 0045). System lists what was
   * granted until the plugin's next version, or until it is deactivated, so the
   * admin can turn it off. Uploaded plugins still wait for an approval.
   */
  async function grantBundledPermissions(): Promise<void> {
    const session = sessionOf(database);
    const records = await listPlugins(database);
    const names = new Set(records.map((record) => record.name));
    for (const source of await siteNoticeSources(session)) {
      if (source.startsWith(GRANTED_SOURCE) && !names.has(source.slice(GRANTED_SOURCE.length))) {
        await recordSiteNotices(session, source, []);
      }
    }
    for (const record of records) {
      const plugin = discovered.get(record.name);
      if (plugin?.bundled !== true || plugin.manifest === null) continue;
      const source = `${GRANTED_SOURCE}${record.name}`;
      const subject = `plugin:${record.name}@${plugin.manifest.version}`;
      const granted =
        record.status === "active"
          ? unapprovedPermissions(approvedOf(record), plugin.manifest.permissions)
          : [];
      if (granted.length > 0) {
        await approvePluginPermissions(database, record.name, plugin.manifest.permissions);
        await recordSiteNotices(
          session,
          source,
          [
            {
              code: "bundled_permissions_granted",
              subject,
              message: `${record.name} ${plugin.manifest.version} came with the core's update and was granted its new permissions: ${granted.join(", ")}. Deactivate it in Plugins if the site should not allow them`,
            },
          ],
          (message) => log("info", message),
        );
        continue;
      }
      const stored = (await readSiteNotices(session)).filter(
        (notice) =>
          notice.code === "bundled_permissions_granted" &&
          notice.subject.startsWith(`plugin:${record.name}@`),
      );
      if (stored.some((notice) => notice.subject !== subject) || record.status !== "active") {
        await recordSiteNotices(session, source, []);
      }
    }
  }

  /** Says in System what an update left: a restart recommended, or why it failed. */
  async function updateNotice(name: string, failure: string | null): Promise<void> {
    const subject = `plugin:${name}`;
    const notices: SiteNotice[] = [];
    if (failure !== null) notices.push({ code: "plugin_update_failed", subject, message: failure });
    if (restart.has(name)) {
      notices.push({
        code: "restart_recommended",
        subject,
        message: `${name} was updated without a restart: its previous module stays in the server's memory until the server restarts`,
      });
    }
    await recordSiteNotices(sessionOf(database), `update:${name}`, notices);
  }

  async function updated(name: string, version: string): Promise<void> {
    if (imported.has(name)) restart.add(name);
    await updateNotice(name, null);
    log("info", `The plugin "${name}" now uses ${version}`);
    options.changed?.();
  }

  /** An uploaded plugin's versions on disk, newest first; none for any other plugin. */
  function storedVersions(name: string): string[] {
    const found = discovered.get(name);
    if (found?.uploaded !== true || options.uploads === undefined) return [];
    return options.uploads.store.versions("plugin", name).map((item) => item.version);
  }

  /** The version the last update came from, while it is kept and the update is the one in use. */
  function rollbackTarget(name: string): string | null {
    const last = lastUpdates[name];
    const current = discovered.get(name)?.version;
    if (last === undefined || last.to !== current) return null;
    return storedVersions(name).includes(last.from) ? last.from : null;
  }

  async function rememberUpdate(name: string, from: string | null): Promise<void> {
    const next = { ...lastUpdates };
    const to = discovered.get(name)?.version;
    if (from === null || to == null) delete next[name];
    else next[name] = { from, to };
    lastUpdates = next;
    await writePluginUpdates(sessionOf(database), next);
  }

  /** Deletes a kept version and the copies of its tables. */
  async function deleteVersion(name: string, version: string, why: string): Promise<void> {
    await options.uploads?.store.remove("plugin", name, version);
    for (const copy of await listPluginSnapshots(database)) {
      if (copy.plugin === name && copy.version === version) {
        await deletePluginSnapshot(database, copy.migrationId);
      }
    }
    log("info", `${why}: ${name} ${version} and the copies of its tables were deleted`);
  }

  /**
   * Retention (ADR 0044): the version in use and the two previous ones. Never
   * the last update's origin, nor a version whose module is in memory.
   */
  async function retain(name: string): Promise<void> {
    const current = discovered.get(name)?.version;
    if (current == null) return;
    const protect = new Set(imported.get(name) ?? []);
    const target = rollbackTarget(name);
    if (target !== null) protect.add(target);
    for (const version of versionsToDelete(storedVersions(name), current, protect)) {
      await deleteVersion(name, version, "Retention");
    }
  }

  /** The kept version of an uploaded plugin, read from its `plugin.json`. */
  function keptVersion(name: string, version: string): Usable {
    const uploads = options.uploads;
    const stored = uploads?.store.versions("plugin", name).find((item) => item.version === version);
    if (uploads === undefined || stored === undefined) {
      throw new NotFoundError(`No uploaded version ${version} of "${name}"`);
    }
    const found = discoverPlugin(
      stored.root,
      { coreVersion: uploads.coreVersion },
      { name, version },
    );
    if (found.problem !== null || found.manifest === null || found.root === null) {
      throw new ConflictError(
        `${name} ${version} cannot be used: ${found.problem?.field}: ${found.problem?.message}`,
      );
    }
    return found as Usable;
  }

  /** An uploaded plugin, refused otherwise: the deployment updates the others. */
  function uploadedPlugin(name: string): DiscoveredPlugin & { version: string } {
    const current = discovered.get(name);
    if (current === undefined || !current.uploaded || current.version === null) {
      throw new ConflictError(
        `"${name}" is not an uploaded plugin: the deployment updates it (cms.config.ts), at a restart`,
      );
    }
    return current as DiscoveredPlugin & { version: string };
  }

  /** The keys of a plugin's stored settings and secrets. */
  async function storedSettings(name: string): Promise<string[]> {
    return (await listSettings(sessionOf(database)))
      .map(({ key }) => key)
      .filter((key) => pluginOfSettingKey(key)?.plugin === name)
      .sort();
  }

  /**
   * Stops a running plugin. `shutdown`: the server stops, which changes
   * nothing a notice tells (and its database may be closing).
   */
  async function halt(name: string, shutdown = false): Promise<void> {
    const instance = running.get(name);
    if (instance === undefined) return;
    running.delete(name);
    capabilities.unregister(name);
    options.definitions?.setRunning(name, false);
    instance.close();
    if (!shutdown) await headNotices();
    if (instance.definition.deactivate === undefined) return;
    try {
      await withTimeout(
        Promise.resolve(instance.definition.deactivate(instance.context)),
        timeoutMs,
        "deactivate",
      );
    } catch (error) {
      log("warn", `The plugin "${name}" failed to deactivate cleanly: ${plainMessage(error)}`);
    }
  }

  return {
    safeMode,

    async list(access) {
      manage(access);
      const records = await listPlugins(database);
      for (const record of records) await deletedCopy(record.name);
      const names = new Set([...discovered.keys(), ...records.map((r) => r.name)]);
      return [...names]
        .sort()
        .map((name) => state(name, records.find((r) => r.name === name) ?? null));
    },

    async install(name, access) {
      manage(access);
      const plugin = usable(name);
      // Its admin code imports only the admin's shared copies (ADR 0037).
      if (plugin.manifest.admin !== undefined) {
        const [first] = (await checkAdminModules(plugin.root, plugin.manifest.admin)).problems;
        if (first !== undefined) {
          const where = first.file === null ? "" : `${first.file}:${first.line}:${first.column}: `;
          throw new ConflictError(`The plugin "${name}" cannot be used: ${where}${first.message}`);
        }
      }
      const { namespace } = plugin.manifest;
      const holder = (await listPlugins(database)).find(
        (other) => other.name !== name && namespace !== undefined && other.namespace === namespace,
      );
      if (holder !== undefined) {
        throw new ConflictError(
          `The namespace "${namespace}" of its blocks is used by the plugin "${holder.name}"`,
        );
      }
      // Its slugs, before anything is created: nothing takes them until it is activated.
      const definitions = definitionsFor(name, plugin.manifest);
      await definitions?.claim(name, await definitionSet(name, plugin.manifest));
      await installPlugin(database, { name, version: plugin.manifest.version });
      await registerBlocks(name, plugin.manifest);
      // Installed again after its data was deleted: the copy is offered.
      await deletedCopy(name);
      return state(name, await getPlugin(database, name));
    },

    async update(name, version, access) {
      manage(access);
      const uploads = options.uploads;
      if (uploads === undefined) throw new ConflictError("Updates from uploads are not available");
      return uploads.store.locked(name, async () => {
        const current = uploadedPlugin(name);
        const record = await recorded(name);
        if (current.version === version) {
          throw new ConflictError(`"${name}" already uses ${version}`);
        }
        const nextPlugin = keptVersion(name, version);
        const permissions = unapprovedPermissions(
          approvedOf(record),
          nextPlugin.manifest.permissions,
        );
        const preview = await previewPluginTables(database, name, {
          version,
          tables: nextPlugin.manifest.tables,
        });
        if (!preview.applicable) {
          throw new ConflictError(
            `The tables of ${name} ${version} cannot be applied: ${preview.problems.join("; ")}`,
          );
        }
        const definitions = definitionsFor(name, nextPlugin.manifest);
        const items = await planDefinitions(definitions, name, nextPlugin.manifest);
        if (access.confirm !== true) {
          return {
            status: "needsConfirmation",
            version,
            permissions,
            manifest: nextPlugin.manifest,
            preview,
            definitions: items,
          };
        }
        // Its new slugs, before anything is created.
        await definitions?.claim(name, await definitionSet(name, nextPlugin.manifest));
        const old = running.get(name);
        if (old === undefined) {
          // Not running: it uses the new version from now on; its tables change at activation.
          await registerBlocks(name, nextPlugin.manifest);
          discovered.set(name, nextPlugin);
          uploads.registerSettings?.(nextPlugin);
          await approvePluginPermissions(database, name, nextPlugin.manifest.permissions);
          await updated(name, version);
          await rememberUpdate(name, current.version);
          await retain(name);
          return { status: "updated", version };
        }
        // a. The new module, without a context: one that does not load changes nothing.
        let prepared: Prepared;
        try {
          prepared = await prepare(name, nextPlugin, record.segment);
        } catch (error) {
          throw new PluginLoadError(
            name,
            `${name} ${version} was not installed, and ${current.version} keeps running. ${plainMessage(error)}`,
          );
        }
        const previous: Prepared = {
          plugin: current as Usable,
          definition: old.definition,
          assets: old.assets,
        };
        // b–c. The old one stops; d. the tables change, copied first when they do.
        await halt(name);
        let migration: string | null | undefined;
        let expanded: { registry: PluginDefinitionsRegistry; before: PluginDefinitionSet } | null =
          null;
        try {
          await registerBlocks(name, nextPlugin.manifest);
          const applied = await applyPluginTables(database, preview, {
            confirm: true,
            snapshotDirectory: options.snapshotDirectory,
          });
          if (applied.status !== "applied") throw new Error("Its tables were not applied");
          migration = applied.migrationId;
          await approvePluginPermissions(database, name, nextPlugin.manifest.permissions);
          discovered.set(name, nextPlugin);
          uploads.registerSettings?.(nextPlugin);
          // What its content types add, before the new code runs (ADR 0044).
          if (definitions !== null) {
            const before = definitions.current(name);
            await definitions.apply(
              name,
              await definitionSet(name, nextPlugin.manifest),
              "expand",
              {
                confirm: false,
              },
            );
            expanded = { registry: definitions, before };
          }
          // e. The new one starts.
          await launch(name, prepared, record.segment);
        } catch (error) {
          const reason = plainMessage(error);
          await rollBack(name, previous, record, migration, expanded);
          const message = `The update of ${name} to ${version} failed (${reason}); ${current.version} runs again`;
          await updateNotice(name, message);
          log("error", message);
          throw new PluginLoadError(name, message);
        }
        // What they remove, once the new code runs: confirmed in the dialog.
        await contract(definitions, name, nextPlugin.manifest);
        // f. Its pages render otherwise: the cache empties.
        await updated(name, version);
        await rememberUpdate(name, current.version);
        await retain(name);
        return { status: "updated", version };
      });
    },

    async rollback(name, access) {
      manage(access);
      const uploads = options.uploads;
      if (uploads === undefined) throw new ConflictError("Rollbacks need uploads");
      return uploads.store.locked(name, async () => {
        const current = uploadedPlugin(name);
        const target = rollbackTarget(name);
        if (target === null) {
          throw new ConflictError(
            `"${name}" has no update to roll back, or its previous version was deleted`,
          );
        }
        const previous = keptVersion(name, target);
        const record = await recorded(name);
        // The update kept a copy of its tables when it changed them: that copy comes back.
        const [latest] = await pluginTablesHistory(database, name);
        const copy =
          latest?.kind === "migrate" &&
          latest.toVersion === current.version &&
          latest.fromVersion === target &&
          snapshotAvailable(latest.snapshot)
            ? latest.id
            : null;
        let preview: PluginTablesPreview | null = null;
        let lost: PluginRestoreLoss[] = [];
        if (copy !== null) lost = await previewPluginTablesRestore(database, copy);
        else {
          preview = await previewPluginTables(database, name, {
            version: target,
            tables: previous.manifest.tables,
          });
          if (!preview.applicable) {
            throw new ConflictError(
              `The tables of ${name} ${target} cannot be applied: ${preview.problems.join("; ")}`,
            );
          }
        }
        // Content types never come back from a copy: the plan to the previous ones (ADR 0044).
        const definitions = definitionsFor(name, previous.manifest);
        const items = await planDefinitions(definitions, name, previous.manifest);
        if (access.confirm !== true) {
          return {
            status: "needsConfirmation",
            version: target,
            tables: copy === null ? "plan" : "restore",
            lost,
            preview,
            definitions: items,
          };
        }
        await definitions?.claim(name, await definitionSet(name, previous.manifest));
        const old = running.get(name);
        let prepared: Prepared | null = null;
        if (old !== undefined) {
          try {
            prepared = await prepare(name, previous, record.segment);
          } catch (error) {
            throw new PluginLoadError(
              name,
              `${name} ${target} cannot load, and ${current.version} keeps running. ${plainMessage(error)}`,
            );
          }
          await halt(name);
        }
        try {
          if (copy !== null) await restorePluginTables(database, copy);
          else if (preview !== null && old !== undefined) {
            // A plugin that is not running gets these tables when it is activated.
            await applyPluginTables(database, preview, {
              confirm: true,
              snapshotDirectory: options.snapshotDirectory,
            });
          }
          await registerBlocks(name, previous.manifest);
          discovered.set(name, previous);
          uploads.registerSettings?.(previous);
          // Back to what that version asked for: an update again asks again.
          await approvePluginPermissions(database, name, previous.manifest.permissions);
          if (prepared !== null) {
            await definitions?.apply(name, await definitionSet(name, previous.manifest), "expand", {
              confirm: false,
            });
            await launch(name, prepared, record.segment);
            await definitions?.apply(
              name,
              await definitionSet(name, previous.manifest),
              "contract",
              {
                confirm: true,
              },
            );
          }
        } catch (error) {
          const failure = await leftDeactivated(name, error);
          await updateNotice(name, failure.message);
          throw failure;
        }
        await rememberUpdate(name, null);
        await updated(name, target);
        return { status: "rolledBack", version: target };
      });
    },

    async restoreData(name, access) {
      manage(access);
      const record = await recorded(name);
      const copy = await deletedCopy(name);
      if (copy === null) {
        throw new ConflictError(`"${name}" has no copy of deleted data to restore`);
      }
      if (!copy.available) {
        throw new ConflictError(
          `The copy of "${name}"'s deleted data is not on this server: a restored backup does not bring copies back`,
        );
      }
      if (record.status !== "inactive" || running.has(name)) {
        throw new ConflictError(`"${name}" must be installed and deactivated to restore its data`);
      }
      if (access.confirm !== true) {
        return {
          status: "needsConfirmation",
          takenAt: copy.takenAt,
          version: copy.version,
          tables: await countPluginSnapshotRows(database, copy.id),
        };
      }
      await restorePluginTables(database, copy.id);
      deletedCopies.delete(name);
      log("info", `The data of "${name}" was restored from its copy`);
      return { status: "restored" };
    },

    async deletePreviousVersions(name, access) {
      manage(access);
      const uploads = options.uploads;
      if (uploads === undefined) throw new ConflictError("Deleting versions needs uploads");
      return uploads.store.locked(name, async () => {
        const current = uploadedPlugin(name);
        const inMemory = imported.get(name) ?? new Set<string>();
        const versions = versionsToDelete(storedVersions(name), current.version, inMemory, 0);
        const target = rollbackTarget(name);
        if (access.confirm !== true) {
          return {
            status: "needsConfirmation",
            versions,
            endsRollback: target !== null && versions.includes(target),
          };
        }
        for (const version of versions) await deleteVersion(name, version, "Deleted by an admin");
        if (target !== null && versions.includes(target)) await rememberUpdate(name, null);
        return { status: "deleted", versions };
      });
    },

    async upload(body, declaredLength, access) {
      capabilities.require(access.actor, "plugins:install", "upload plugins");
      const uploads = options.uploads;
      if (uploads === undefined || !uploads.allowed) {
        throw new ForbiddenError(
          "Uploads are turned off in cms.config.ts (plugins.allowUploads): install plugins with the deployment",
          "plugins:install",
        );
      }
      // The permission is checked before the body is read: nothing is written without it.
      const result = await uploads.store.receive(body, declaredLength, (zipPath) =>
        uploads.store.store(zipPath, {
          kind: "plugin",
          // The bundled plugins and those of cms.config.ts belong to the deployment.
          declared: (_kind, name) => {
            const found = discovered.get(name);
            return found !== undefined && !found.uploaded;
          },
        }),
      );
      const { name, version, root } = result.version;
      const record = await getPlugin(database, name);
      // An installed plugin keeps the version it runs: an update is a step of its own (ADR 0044).
      if (record === null || record.status === "uninstalled") {
        const found = discoverPlugin(root, { coreVersion: uploads.coreVersion }, { name, version });
        discovered.set(name, found);
        uploads.registerSettings?.(found);
      }
      return { status: result.status, version, plugin: state(name, record) };
    },

    async approve(name, access) {
      manage(access);
      const plugin = usable(name);
      const record = await recorded(name);
      await approvePluginPermissions(database, name, plugin.manifest.permissions);
      // Active and waiting for these permissions since the boot: it starts now.
      if (record.status === "active" && !running.has(name) && !(safeMode && !plugin.bundled)) {
        try {
          await start(name, false);
        } catch (error) {
          if (!(error instanceof PluginLoadError)) throw error;
        }
      }
      return state(name, await getPlugin(database, name));
    },

    async activate(name, access) {
      manage(access);
      if (disabled.has(name)) {
        throw new ConflictError(
          `The plugin "${name}" is turned off in cms.config.ts: turn it on there`,
        );
      }
      if (safeMode && discovered.get(name)?.bundled !== true) {
        throw new ConflictError("The site is in safe mode: only bundled plugins can be activated");
      }
      const overlaps = running.has(name)
        ? []
        : headOverlapsOf(name, discovered.get(name)?.manifest?.head);
      if (overlaps.length > 0 && access.overlap === undefined) {
        return { status: "headOverlap", overlaps };
      }
      if (access.overlap === "replace") {
        for (const overlap of overlaps) refuseRequired(overlap.plugin, "deactivated");
        for (const overlap of overlaps) {
          await halt(overlap.plugin);
          await setPluginStatus(database, overlap.plugin, "inactive");
        }
        if (overlaps.length > 0) {
          options.changed?.();
          await recountHidden(new Set(overlaps.map((overlap) => overlap.plugin)));
        }
      }
      const wasRunning = running.has(name);
      const result = await start(name, access.confirm === true);
      if (result.status === "active" && !wasRunning) {
        // The admin's latest choice wins a key two plugins write (ADR 0048).
        activations.set(name, Date.now());
        await writePluginActivations(sessionOf(database), activations);
        await headNotices();
      }
      return result;
    },

    async deactivate(name, access) {
      manage(access);
      refuseRequired(name, "deactivated");
      await recorded(name);
      await halt(name);
      await setPluginStatus(database, name, "inactive");
      await recordSiteNotices(sessionOf(database), `${GRANTED_SOURCE}${name}`, []);
      options.changed?.();
      await recountHidden(new Set([name]));
      return state(name, await getPlugin(database, name));
    },

    async deactivationPlan(name, access) {
      manage(access);
      await recorded(name);
      const types = registered.get(name) ?? [];
      const counts = await countBlockUses(database, new Map([[name, new Set(types)]]));
      const session = sessionOf(database);
      const routes: DeactivationPlan["routes"] = [];
      for (const owned of options.definitions?.owned(name) ?? []) {
        if (owned.detached || owned.kind === "singleton") continue;
        const paths =
          owned.kind === "collection"
            ? await collectionRouteCount(session, owned.slug)
            : await termRouteCount(session, owned.slug);
        routes.push({ kind: owned.kind, slug: owned.slug, paths });
      }
      return { blockUses: counts.get(name) ?? 0, routes };
    },

    installedBlocks() {
      return [...registered].flatMap(([name, types]) => {
        const manifest = discovered.get(name)?.manifest;
        if (types.length === 0 || manifest?.namespace === undefined) return [];
        return [
          {
            plugin: name,
            label: manifest.label,
            running: running.has(name),
            namespace: manifest.namespace,
            blocks: manifest.blocks,
          },
        ];
      });
    },

    async settled() {
      while (recounting !== null) await recounting;
    },

    async uninstall(name, access) {
      manage(access);
      refuseRequired(name, "uninstalled");
      await recorded(name);
      let settings: string[] = [];
      if (access.deleteData === true) {
        const tables = await previewPluginTablesRemoval(database, name);
        settings = await storedSettings(name);
        const jobs = await countJobs(database, name);
        await redirects.load();
        const rules = redirects.count(name);
        const content: { collection: string; entries: number }[] = [];
        for (const item of options.definitions?.owned(name) ?? []) {
          if (item.kind !== "collection") continue;
          content.push({
            collection: item.slug,
            entries: await countEntries(sessionOf(database), item.slug),
          });
        }
        if (
          (tables.length > 0 ||
            settings.length > 0 ||
            jobs > 0 ||
            rules > 0 ||
            content.length > 0) &&
          access.confirm !== true
        ) {
          return { status: "needsConfirmation", tables, settings, jobs, redirects: rules, content };
        }
      }
      await halt(name);
      if (access.deleteData === true) {
        await dropPluginTables(database, name, {
          confirm: true,
          snapshotDirectory: options.snapshotDirectory,
        });
        // Its settings and secrets go with its data (ADR 0039).
        const session = sessionOf(database);
        for (const key of settings) await deleteSetting(session, key);
        await deleteJobs(database, name);
        await redirects.removeAll(name);
        if (settings.length > 0) log("info", `The settings of "${name}" were deleted`);
      }
      // Its content types stay with their content, detached, its own (ADR 0044).
      await options.definitions?.detach(name);
      await setPluginStatus(database, name, "uninstalled");
      unregisterBlocks(name);
      await failed(name, null);
      await recordHidden(name, 0);
      options.changed?.();
      return { status: "uninstalled" };
    },

    redirect(path) {
      return redirects.resolve(path, (name) => running.has(name));
    },

    async boot() {
      await redirects.load();
      lastUpdates = await readPluginUpdates(sessionOf(database));
      activations = await readPluginActivations(sessionOf(database));
      // A restart loads only the versions in use: what an update said is past.
      for (const source of await siteNoticeSources(sessionOf(database))) {
        if (source.startsWith("update:")) await recordSiteNotices(sessionOf(database), source, []);
      }
      // A bundled plugin the site has never recorded is on by default (phase 4
      // decision 8), on a new site and on one upgraded from before it shipped:
      // installed, its permissions approved (it ships with the core), active.
      // Once recorded, what an admin chose stays: deactivated, or uninstalled.
      for (const plugin of discovered.values()) {
        if (!plugin.bundled || plugin.name === null || plugin.manifest === null) continue;
        if (plugin.problem !== null || (await getPlugin(database, plugin.name)) !== null) continue;
        const holder = (await listPlugins(database)).find(
          (other) =>
            plugin.manifest?.namespace !== undefined &&
            other.namespace === plugin.manifest.namespace,
        );
        if (holder !== undefined) {
          log(
            "error",
            `The bundled plugin "${plugin.name}": its namespace is used by "${holder.name}"`,
          );
          continue;
        }
        try {
          await definitionsFor(plugin.name, plugin.manifest)?.claim(
            plugin.name,
            await definitionSet(plugin.name, plugin.manifest),
          );
        } catch (error) {
          if (!(error instanceof CmsError)) throw error;
          log("error", `The bundled plugin "${plugin.name}": ${plainMessage(error)}`);
          continue;
        }
        await installPlugin(database, { name: plugin.name, version: plugin.manifest.version });
        await approvePluginPermissions(database, plugin.name, plugin.manifest.permissions);
        if (disabled.has(plugin.name)) {
          log(
            "info",
            `The bundled plugin "${plugin.name}" was installed, turned off in cms.config.ts`,
          );
          continue;
        }
        await setPluginStatus(database, plugin.name, "active");
        log("info", `The bundled plugin "${plugin.name}" was installed and activated`);
      }
      // Every installed plugin's blocks, active or not, before any module loads.
      for (const record of await listPlugins(database)) {
        if (record.status === "uninstalled") continue;
        const found = discovered.get(record.name);
        if (found?.manifest == null || found.problem !== null) continue;
        try {
          await registerBlocks(record.name, found.manifest);
        } catch (error) {
          if (!(error instanceof CmsError)) throw error;
          await failed(record.name, plainMessage(error));
          if (record.status === "active") {
            await setPluginStatus(database, record.name, "inactive");
            record.status = "inactive";
          }
          log("error", `The plugin "${record.name}": ${plainMessage(error)}`);
        }
      }
      for (const record of await listPlugins(database)) {
        if (disabled.has(record.name) && record.status === "active") {
          await setPluginStatus(database, record.name, "inactive");
          log("info", `The plugin "${record.name}" is turned off in cms.config.ts`);
        }
        // A plugin the site needs is active, whatever was recorded.
        if (required.has(record.name) && record.status === "inactive") {
          await setPluginStatus(database, record.name, "active");
        }
      }
      for (const name of required) {
        const found = discovered.get(name);
        if (found?.problem != null || (await getPlugin(database, name))?.status !== "active") {
          throw new ConflictError(
            `The bundled plugin "${name}" could not be installed${
              found?.problem == null ? "" : `: ${found.problem.message}`
            }. The site needs it: reinstall the CMS`,
          );
        }
      }
      await grantBundledPermissions();
      for (const record of await listPlugins(database)) {
        if (record.status !== "active") continue;
        const found = discovered.get(record.name);
        if (required.has(record.name)) {
          // The site cannot be served without it: a clear stop, not a site without its pages.
          const stop = (reason: string) =>
            new ConflictError(
              `The bundled plugin "${record.name}" could not start: ${reason}. The site needs it: restore the database's last copy or report the problem`,
            );
          const result = await start(record.name, confirmDestructive).catch((error: unknown) => {
            throw stop(plainMessage(error));
          });
          if (result.status === "needsApproval") throw stop("it waits for new permissions");
          if (result.status !== "active") {
            throw stop(
              "its content types or tables need a confirmed change (set CMS_CONFIRM_DESTRUCTIVE=1 to apply it at boot)",
            );
          }
          continue;
        }
        if (safeMode && found?.bundled !== true) {
          log("warn", `Safe mode: the plugin "${record.name}" is not loaded`);
          continue;
        }
        try {
          const result = await start(record.name, confirmDestructive);
          if (result.status === "needsApproval") {
            // A deployment brought a version that asks for more: it waits, still
            // active, and starts once an admin approves (ADR 0044).
            const reason = `it waits for an admin to approve its new permissions: ${result.permissions.join(", ")}`;
            await failed(record.name, `Not loaded: ${reason}`);
            log("warn", `The plugin "${record.name}" is not loaded: ${reason}`);
          } else if (result.status !== "active") {
            // It waits, still active: activating it with the confirmation, or a
            // boot with CMS_CONFIRM_DESTRUCTIVE, applies the change (ADR 0007).
            const reason =
              "its tables or content types need a confirmed change: activate it again to see it, or set CMS_CONFIRM_DESTRUCTIVE=1 to apply it at boot";
            await failed(record.name, `Not loaded: ${reason}`);
            log("warn", `The plugin "${record.name}" is not loaded: ${reason}`);
          }
        } catch (error) {
          if (!(error instanceof PluginLoadError || error instanceof CmsError)) throw error;
          if (!(error instanceof PluginLoadError)) {
            await failed(record.name, plainMessage(error));
            await setPluginStatus(database, record.name, "inactive");
            log(
              "error",
              `The plugin "${record.name}" was left deactivated: ${plainMessage(error)}`,
            );
          }
        }
      }
      // Those that did not start at boot: their blocks no longer show.
      const left = (await listPlugins(database)).filter(
        (record) =>
          record.status !== "uninstalled" && failures.has(record.name) && !running.has(record.name),
      );
      if (left.length > 0) await recountHidden(new Set(left.map((record) => record.name)));
    },

    async snapshots(access) {
      manage(access);
      return listPluginSnapshots(database);
    },

    async deleteSnapshot(id, access) {
      manage(access);
      const copy = (await listPluginSnapshots(database)).find((s) => s.migrationId === id);
      if (copy === undefined) throw new NotFoundError(`No copy ${id} of a plugin's tables`);
      await deletePluginSnapshot(database, id);
      log("info", `The copy ${id} of the tables of "${copy.plugin}" was deleted`);
    },

    async stop() {
      for (const name of [...running.keys()]) await halt(name, true);
      while (recounting !== null) await recounting;
    },

    blockRenders() {
      const renders: Record<string, BlockRender> = {};
      for (const [name, types] of registered) {
        const blocks = running.get(name)?.definition.blocks;
        for (const type of types) {
          const block = type.slice(type.indexOf("/") + 1);
          const defined = blocks?.[block];
          renders[type] =
            defined === undefined
              ? HIDDEN_BLOCK
              : defined.load === undefined
                ? defined.render
                : loaded(defined);
        }
      }
      return renders;
    },

    blockLoaders() {
      const loaders = new Map<string, RunningBlockLoader>();
      for (const [name, types] of registered) {
        const instance = running.get(name);
        if (instance === undefined) continue;
        for (const type of types) {
          const load = instance.definition.blocks?.[type.slice(type.indexOf("/") + 1)]?.load;
          if (load !== undefined)
            loaders.set(type, { plugin: name, load, context: instance.context });
        }
      }
      return loaders;
    },

    blockTypes(name) {
      return registered.get(name) ?? [];
    },

    runningJobs() {
      return [...running].flatMap(([name, instance]) =>
        instance.definition.jobs === undefined
          ? []
          : [{ name, jobs: instance.definition.jobs, context: instance.context }],
      );
    },

    runningRoutes() {
      return [...running].flatMap(([name, instance]) => {
        const routes = instance.definition.routes ?? [];
        const webhooks = instance.definition.webhooks ?? [];
        const forms = instance.definition.forms ?? [];
        const antispam = instance.definition.antispam ?? null;
        const head = instance.definition.head ?? null;
        return routes.length + webhooks.length + forms.length > 0 ||
          antispam !== null ||
          head !== null
          ? [
              {
                name,
                routes,
                webhooks,
                forms,
                antispam,
                head,
                headDeclaration: instance.manifest.head ?? null,
                activatedAt: activations.get(name) ?? 0,
                context: instance.context,
              },
            ]
          : [];
      });
    },

    runningAdmin() {
      return [...running].flatMap(([name, instance]) => {
        const { admin } = instance.manifest;
        if (admin === undefined || adminModulePaths(admin).length === 0) return [];
        const url = (path: string) => instance.assets.url(path);
        const namespace = instance.manifest.namespace;
        return [
          {
            name,
            label: instance.manifest.label,
            pages: admin.pages.map((page) => ({
              name: page.name,
              label: page.label,
              capability: page.capability,
              url: url(page.module),
            })),
            slots: admin.slots.map((slot) => ({
              slot: slot.slot,
              url: url(slot.module),
              ...(slot.collections !== undefined && { collections: slot.collections }),
            })),
            blockEditors: Object.fromEntries(
              Object.entries(admin.blockEditors).map(([block, path]) => [
                `${namespace ?? ""}/${block}`,
                url(path),
              ]),
            ),
          },
        ];
      });
    },

    runningDimensions() {
      return [...running].flatMap(([name, instance]) => {
        const { namespace } = instance.manifest;
        if (namespace === undefined) return [];
        return Object.entries(instance.manifest.visitor).flatMap(([dimension, declared]) => {
          const resolver = instance.definition.visitor?.[dimension];
          if (resolver === undefined) return [];
          return [
            {
              plugin: name,
              name: `${namespace}:${dimension}`,
              values: declared.values,
              anonymous: declared.anonymous,
              resolve: (user: PluginVisitorUser) => resolver(user, instance.context),
            },
          ];
        });
      });
    },

    runningAssets() {
      return [...running].map(([name, instance]) => ({
        name,
        namespace: instance.manifest.namespace ?? null,
        listed: instance.manifest.assets,
        assets: instance.assets,
        csp: blockCspSources(name, instance.manifest),
      }));
    },
    cspSettingBound(key) {
      return cspSettingKeys(discovered.values()).has(key);
    },
    fetchHostSettingBound(key) {
      return fetchHostSettingKeys(discovered.values()).has(key);
    },
  };
}
