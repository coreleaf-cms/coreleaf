import { type FSWatcher, mkdirSync, readFileSync, watch } from "node:fs";
import type { ModuleHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ActiveTheme,
  adoptBundledDefinitions,
  type CapabilityRegistry,
  type ChangeEvents,
  CMS_VERSION,
  type ConfigService,
  createCapabilityRegistry,
  createChangeEvents,
  createConfigService,
  createContentPackLoader,
  createEntriesService,
  createHooks,
  createJobRunner,
  createMailService,
  createMediaService,
  createMenusService,
  createPackageStore,
  createPlugins,
  createPublicSite,
  createSchemaRegistry,
  createSettingsRegistry,
  createSettingsService,
  createSingletonsService,
  createTemplateData,
  createTermsService,
  createThemes,
  createUsersService,
  cspSettingEffect,
  cspSettingKeys,
  DEFAULT_LOCALE_SETTING,
  type DiscoveredPlugin,
  type DiscoveredTheme,
  discoverPlugins,
  discoverThemes,
  dismissLostSecret,
  type EntriesService,
  type Environment,
  FRONT_PAGE_NOTICES,
  fetchHostSettingEffect,
  fetchHostSettingKeys,
  frontPageNotices,
  frontPageShows,
  type Hooks,
  type ImageProcessor,
  loadImageProcessor,
  lostSecretNotices,
  MAIL_JOB,
  type MailTransport,
  type MediaLimits,
  type MediaService,
  type MenusService,
  mediaSettingEffect,
  mediaSettingReferences,
  moveRenamedSettings,
  type PackageStore,
  type PackDefinitions,
  type PluginDefinitionSet,
  type Plugins,
  patternSettingEffect,
  pluginSettingDefinitions,
  publicEntryPath,
  RENAMED_SETTINGS,
  REQUIRED_PLUGINS,
  readingNotices,
  readReadingSettings,
  readSiteNotices,
  readThemeVersions,
  recordSiteNotices,
  removeStaleTempFiles,
  rolesWithout,
  type SchemaRegistry,
  type SecretStatus,
  type SettingDefinition,
  type SettingsRegistry,
  type SettingsService,
  type SiteNotice,
  type StorageDriver,
  sharedRoutePatterns,
  siteLocaleEffect,
  type Themes,
  themeQueryNotices,
  themeSettingDefinitions,
  themeTokensSettings,
  type UsersService,
  uploadedChoices,
  ValidationError,
} from "@coreleaf/core";
import {
  countEntryTemplates,
  countUsers,
  createDatabase,
  type Database,
  fillMediaSearchNames,
  getJob,
  type JobRecord,
  listJobs,
  listJobsNamed,
  listMenuLocations,
  listPlugins,
  parseDatabaseUrl,
  pingDatabase,
  retryJob,
  sessionOf,
  sqliteFileOf,
} from "@coreleaf/db";
import {
  createPageNoticeLog,
  createRenderErrorLog,
  createUnknownTypeLog,
  type PageNoticeLog,
  type RenderErrorLog,
  type UnknownTypeLog,
} from "@coreleaf/render";
import {
  type BlockAttr,
  blockType,
  type ContentRegistry,
  createBaseContentRegistry,
  routePatternOf,
  themeTokensSettingKey,
} from "@coreleaf/schema";
import type { Job } from "@coreleaf/sdk";
import type { Hono } from "hono";
import { type AppContext, createApp, createClientIp } from "./app.ts";
import { type Auth, betterAuthPasswords, createAuth, sessionCookieNames } from "./auth.ts";
import {
  copyBeforeMigrating,
  readMigrationCopy,
  recordMigrated,
} from "./backup/before-migrating.ts";
import {
  BACKUP_NOTICE_SOURCE,
  createScheduledBackups,
  type ScheduledBackups,
} from "./backup/scheduled.ts";
import { backupSourceOf } from "./backup/source.ts";
import type { ServerConfig } from "./config.ts";
import { slugsInConfigFolder } from "./config-folder.ts";
import { createKeyFile, type EncryptionKeyState, resolveEncryptionKey } from "./encryption-key.ts";
import { createFormDropLog } from "./http/form-drops.ts";
import type { RouteRegistry } from "./http/registry.ts";
import { createInstaller, type Installer } from "./installer.ts";
import type { Logger, StructuredLogger } from "./log/logger.ts";
import { createSmtpTransport } from "./mail.ts";
import { listenHost } from "./proxy/client-address.ts";
import { createSiteAssets } from "./public/assets.ts";
import { createDimensions } from "./public/dimensions.ts";
import {
  createMemoryPageCacheStore,
  createPageCache,
  type PageCache,
} from "./public/page-cache.ts";
import { pageInvalidation } from "./public/page-cache-events.ts";
import type { RenderedPage } from "./public/pipeline.ts";
import { pluginHead } from "./public/plugin-head.ts";
import { createSiteIcons } from "./public/site-icon.ts";
import { createVisitorReader } from "./public/visitor.ts";
import { entryResponder } from "./routes/entries.ts";
import { mediaResponder } from "./routes/media.ts";
import type { ActorEnv } from "./routes/session.ts";
import { createSampleContent } from "./sample-content.ts";
import { registerSharedImports, sharedImportUrls, siteImportsFolder } from "./shared-imports.ts";
import { loadSiteConfig } from "./site-config.ts";
import { backupStorageFromConfig, mediaOriginOf, storageFromConfig } from "./storage.ts";

export type { Logger } from "./log/logger.ts";

export interface ServerOptions {
  logger?: Logger | undefined;
  /**
   * Development (ADR 0058): watches the folders of the themes that are not
   * uploaded, and reloads the active one when its files change, emptying
   * the page cache. `pnpm dev` turns it on; never in production.
   */
  watchThemes?: boolean | undefined;
  /** See `AppContext.clientIp`; for tests. */
  clientIp?: AppContext["clientIp"];
  /** Where secret settings read their variables. Default: `process.env`. */
  env?: Environment | undefined;
  /** Settings besides the built-in ones (plugins from phase 4; tests). */
  settings?: readonly SettingDefinition[] | undefined;
  /**
   * The admin's build folder. Default: `dist` of `@coreleaf/admin`; `null` serves no admin.
   */
  adminDir?: string | null | undefined;
  /**
   * The nodes and marks of rich text, instead of the base ones. For tests
   * only: how plugins register nodes is designed in phase 4.
   *
   * @internal
   */
  content?: ContentRegistry | undefined;
  /**
   * How images are processed, instead of `sharp` when it is installed; `null`
   * runs without processing. For tests.
   *
   * @internal
   */
  images?: ImageProcessor | null | undefined;
  /**
   * The mail transport, instead of SMTP, when `mail` is set in `cms.config.ts`.
   * For tests: messages kept in memory.
   *
   * @internal
   */
  mailTransport?: MailTransport | undefined;
  /**
   * The base theme's folder, instead of `@coreleaf/theme-base`. For tests,
   * such as a base theme that fails to load.
   *
   * @internal
   */
  baseThemeDir?: string | undefined;
  /**
   * The folders of the bundled plugins (ADR 0045). Default: those that ship
   * with the CMS (`@coreleaf/plugin-sections`). For tests.
   *
   * @internal
   */
  bundledPluginDirs?: readonly string[] | undefined;
  /** How long a plugin's module and its activation may take. For tests. @internal */
  pluginTimeoutMs?: number | undefined;
  /** How often the job runner looks for due jobs (ADR 0041); tests shorten it. */
  jobPollMs?: number | undefined;
  /**
   * The backups' bucket, instead of the S3 one `backups.storage` sets (ADR
   * 0060), and how long the first scheduled look waits. For tests.
   *
   * @internal
   */
  backupStorage?: StorageDriver | undefined;
  /** @internal */
  backupStartupDelayMs?: number | undefined;
  /**
   * The roles' capabilities, instead of the built-in registry. For tests:
   * no built-in role has `theme:manage` without `settings:manage`.
   *
   * @internal
   */
  capabilities?: CapabilityRegistry | undefined;
  /**
   * Each public page rendered with a 200, by cache key and with its tags:
   * the page cache's input (task 5), and tests.
   *
   * @internal The tags API for plugins is designed in phase 4.
   */
  onRendered?: ((page: RenderedPage) => void) | undefined;
  /**
   * URLs per sitemap file (default 50,000).
   *
   * @internal For tests, to see the sitemap become an index.
   */
  sitemapMaxUrls?: number | undefined;
}

/** How to see what is wrong with the base theme, for a development site that cannot load it. */
const CHECK_BASE_THEME = "`pnpm --filter coreleaf cli check themes/base` shows every problem.";

/** The folder of `@coreleaf/theme-base`, the theme shipped with the core. */
export function baseThemeDir(): string {
  return dirname(fileURLToPath(import.meta.resolve("@coreleaf/theme-base/package.json")));
}

/** The plugins that ship with the CMS, on by default (phase 4 decision 8, ADR 0045). */
function bundledPluginDirs(): string[] {
  return [
    "@coreleaf/plugin-pages/package.json",
    "@coreleaf/plugin-posts/package.json",
    "@coreleaf/plugin-sections/package.json",
    "@coreleaf/plugin-map/package.json",
    "@coreleaf/plugin-seo/package.json",
    "@coreleaf/plugin-forms/package.json",
  ].map((file) => dirname(fileURLToPath(import.meta.resolve(file))));
}

/** The `preact` the server renders with: themes declare it as a peer (ADR 0005). */
export function preactVersion(): string {
  const file = fileURLToPath(import.meta.resolve("preact/package.json"));
  return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
}

export interface Server {
  app: Hono<ActorEnv>;
  /**
   * The address to listen on: `HOST`, or loopback with the `"tunnel"`
   * proxies (ADR 0053); undefined listens on every address.
   */
  host: string | undefined;
  /** The page cache (ADR 0028), and the bus of changes that empties it. */
  pageCache: PageCache;
  changes: ChangeEvents;
  routes: RouteRegistry;
  database: Database;
  capabilities: CapabilityRegistry;
  hooks: Hooks;
  entries: EntriesService;
  menus: MenusService;
  auth: Auth;
  users: UsersService;
  registry: SchemaRegistry;
  media: MediaService;
  settings: SettingsService;
  config: ConfigService;
  /** The resolved config folder (`CMS_CONFIG_DIR`). */
  configDir: string;
  /** The resolved data directory (`CMS_DATA_DIR`). */
  dataDir: string;
  /** The local storage's folder (`CMS_UPLOADS_DIR`), resolved. */
  uploadsDir: string;
  /** `cms.config.ts` (`CMS_CONFIG_FILE`), resolved. */
  siteConfigFile: string;
  /** The environment variables `cms.config.ts` names (`{ "$env": … }`): names only. */
  siteEnvironment: string[];
  /** Where media files live (ADR 0015, ADR 0023). */
  storage: StorageDriver;
  /** The scheduled backups (ADR 0060); `null` without `backups`, or on Postgres. */
  backups: ScheduledBackups | null;
  /** The key of the secrets entered in the admin (ADR 0025). */
  encryption: EncryptionKeyState;
  /** The available themes and the active one (ADR 0026). */
  themes: Themes;
  /** The plugins found and installed, and their lifecycle (ADR 0033). */
  plugins: Plugins;
  /** Node and mark types rendered without a component, for System. */
  unknownTypes: UnknownTypeLog;
  /** Templates that threw on the public site, for System (ADR 0027). */
  renderErrors: RenderErrorLog;
  /** What the public render worked around, for System (ADR 0027). */
  pageNotices: PageNoticeLog;
  close(): Promise<void>;
}

/** How long the files of a theme in development settle before it is read again. */
const THEME_RELOAD_DELAY_MS = 150;

/** The names of every `{ "$env": … }` in a value, sorted, once each. */
export function environmentNamesOf(value: unknown): string[] {
  const names = new Set<string>();
  const visit = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
    } else if (typeof item === "object" && item !== null) {
      for (const [key, child] of Object.entries(item)) {
        if (key === "$env" && typeof child === "string") names.add(child);
        else visit(child);
      }
    }
  };
  visit(value);
  return [...names].sort();
}

/** Opens and migrates the database, creates the first admin and builds the app. */
export async function createServer(
  config: ServerConfig,
  options: ServerOptions = {},
): Promise<Server> {
  // What System keeps in memory is counted from here (the process's start, in production).
  const started = new Date();
  const logger = options.logger ?? console;
  // Mutable: the installer creates the key file of a new site (ADR 0025).
  const encryption: EncryptionKeyState = resolveEncryptionKey(
    config.CMS_ENCRYPTION_KEY,
    config.CMS_DATA_DIR,
  );
  const encryptionKey = () => encryption.key;
  const databaseConfig = parseDatabaseUrl(config.CMS_DATABASE_URL);
  if (databaseConfig.dialect === "sqlite" && databaseConfig.file !== ":memory:") {
    mkdirSync(dirname(databaseConfig.file), { recursive: true });
  }
  const database = createDatabase(databaseConfig);
  let moduleHooks: ModuleHooks | undefined;
  try {
    // Nothing is migrated without a copy of what was there (ADR 0056).
    const migrationCopy = await copyBeforeMigrating({
      database,
      dataDir: resolve(config.CMS_DATA_DIR),
      coreVersion: CMS_VERSION,
      logger,
    });
    await database.migrate();
    await recordMigrated(database, CMS_VERSION, migrationCopy);
    const capabilities = options.capabilities ?? createCapabilityRegistry();
    // One bus for every service: the page cache listens to it (ADR 0028).
    const changes = createChangeEvents({
      error: (message, details) => (logger.error ?? console.error)(message, details),
    });
    const users = createUsersService({
      database,
      capabilities,
      passwords: betterAuthPasswords,
      changes,
    });
    const installer = createInstaller();
    await bootstrapAdmin(config, database, users, installer, logger);
    const env = options.env ?? process.env;
    const dataDir = resolve(config.CMS_DATA_DIR);
    const packageVersions = { coreVersion: CMS_VERSION, preactVersion: preactVersion() };
    // Themes and plugins uploaded from the admin, a version per folder (ADR 0044).
    const packages = createPackageStore({ dataDir, versions: packageVersions });
    await packages.cleanTemp();
    for (const kind of ["plugin", "theme"] as const) {
      mkdirSync(packages.folderOf(kind), { recursive: true });
    }
    // Their imports by name load the server's own copies, wherever the data
    // directory is; so do the site's own files, cms.config.ts first (ADR 0061).
    moduleHooks = registerSharedImports(
      [packages.folderOf("plugin"), packages.folderOf("theme")],
      sharedImportUrls(),
      siteImportsFolder(config.CMS_SITE_DIR),
    );
    const site = await loadSiteConfig(config.CMS_CONFIG_FILE, logger);
    // Behind proxies (ADR 0053): with "tunnel", loopback only, or no start.
    const { trustedProxies } = site.server;
    const host = listenHost(trustedProxies, config.HOST);
    // An installed plugin keeps the version it was installed with.
    const installedVersions = new Map(
      (await listPlugins(database)).flatMap((plugin) =>
        plugin.status === "uninstalled" ? [] : [[plugin.name, plugin.version] as const],
      ),
    );
    // The page cache is built after the themes: until then there is nothing to empty.
    let themeChanged = (): void => {};
    // An uploaded theme activated once keeps its version (ADR 0044).
    const themeVersions = await readThemeVersions(sessionOf(database));
    // Themes are listed first: each registers the setting of its tokens (ADR 0030).
    const discovered = discoverThemes({
      baseDir: options.baseThemeDir ?? baseThemeDir(),
      themes: site.themes,
      siteDir: config.CMS_SITE_DIR,
      coreVersion: CMS_VERSION,
      preactVersion: packageVersions.preactVersion,
      uploaded: uploadedChoices(packages, "theme", (name) => themeVersions[name]?.version ?? null),
    });
    // Plugins are read without running their code: their settings are the site's (ADR 0039).
    const discoveredPlugins = discoverPlugins({
      bundled: options.bundledPluginDirs ?? bundledPluginDirs(),
      packages: site.plugins.packages,
      siteDir: config.CMS_SITE_DIR,
      coreVersion: CMS_VERSION,
      uploaded: uploadedChoices(packages, "plugin", (name) => installedVersions.get(name) ?? null),
    });
    // cms.config.ts declares a package that was uploaded too: the config wins (ADR 0044).
    await recordSiteNotices(
      sessionOf(database),
      "uploads",
      ignoredUploads(packages, discovered, discoveredPlugins),
      (message) => logger.warn(message),
    );
    // A setting whose key changed keeps its value under the new key (ADR 0047).
    for (const moved of await moveRenamedSettings(sessionOf(database))) {
      logger.info(`Setting moved: ${moved}`);
    }
    // Settings come before the definitions: a plugin's URL pattern can follow one (ADR 0047).
    const settings = lockedSettings(config.CMS_CONFIG_FILE, () =>
      createSettingsRegistry({
        definitions: [
          ...(options.settings ?? []),
          ...themeTokensSettings(discovered),
          ...themeSettingDefinitions(discovered),
          ...pluginSettingDefinitions(discoveredPlugins),
        ],
        locked: site.settings,
        maxUploadBytes: config.CMS_MAX_UPLOAD_BYTES,
        defaultTheme: site.defaultTheme ?? undefined,
      }),
    );
    let registry: SchemaRegistry | undefined;
    const registryNow = (): SchemaRegistry => {
      if (registry === undefined) throw new Error("The schema registry is not ready");
      return registry;
    };
    // Read without running anything: a theme is files (ADR 0058).
    const themes = createThemes({
      session: sessionOf(database),
      discovered,
      defaultTheme: site.defaultTheme ?? undefined,
      log: { info: (message) => logger.info(message), warn: (message) => logger.warn(message) },
      uploads: {
        store: packages,
        allowed: site.plugins.allowUploads,
        versions: packageVersions,
        capabilities,
        registerSettings: (theme) => {
          if (theme.name !== null) {
            settings.define(theme.name, [
              ...themeTokensSettings([theme]),
              ...themeSettingDefinitions([theme]),
            ]);
          }
        },
        pinned: themeVersions,
        changed: () => themeChanged(),
      },
      versions: packageVersions,
    });
    // The settings a block takes origins from (ADR 0049): from the plugins read at boot, then
    // from the plugins' own list, which follows uploads.
    const bootCspSettings = cspSettingKeys(discoveredPlugins);
    let cspBound = (key: string): boolean => bootCspSettings.has(key);
    // The same for the setting an `http:fetch` takes its host from (ADR 0034).
    const bootFetchHostSettings = fetchHostSettingKeys(discoveredPlugins);
    let fetchHostBound = (key: string): boolean => bootFetchHostSettings.has(key);
    const effects = {
      "theme.active": themes.effect,
      [DEFAULT_LOCALE_SETTING]: siteLocaleEffect(database, registryNow),
    };
    const settingsService = createSettingsService({
      database,
      settings,
      capabilities,
      env,
      encryption: encryptionKey,
      effects,
      changes,
      canBeFrontPage: (collection) => registryNow().canBeFrontPage(collection),
      effectOf: (key) =>
        patternSettingEffect(registryNow, key) ??
        cspSettingEffect((one) => cspBound(one), key) ??
        fetchHostSettingEffect((one) => fetchHostBound(one), key) ??
        mediaSettingEffect(database, settings, key),
    });
    await settingsService.storeLocked();
    await themes.start(String(await settingsService.value("theme.active")));
    // In development, a change to a local theme's files shows at the next request (ADR 0058).
    const themeWatchers: FSWatcher[] = [];
    if (options.watchThemes === true && !config.production) {
      let timer: NodeJS.Timeout | undefined;
      const reload = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          themes
            .reload()
            .then((changed) => {
              if (changed) themeChanged();
            })
            .catch((error: unknown) => {
              logger.warn(
                `The theme did not reload: ${error instanceof Error ? error.message : String(error)}`,
              );
            });
        }, THEME_RELOAD_DELAY_MS);
      };
      for (const theme of discovered) {
        if (theme.uploaded || theme.root === null) continue;
        themeWatchers.push(watch(theme.root, { recursive: true }, reload));
      }
    }
    // Without the base theme, a development site has no theme at all: say how to see why.
    const unavailableHint = config.production
      ? undefined
      : () => {
          const problem = themes.baseProblem();
          return problem === null
            ? null
            : `(Development) The base theme could not be loaded: ${problem.field}: ${problem.message}. ${CHECK_BASE_THEME}`;
        };
    const baseProblem = themes.baseProblem();
    if (baseProblem !== null) {
      logger.warn(
        `The base theme could not be loaded (${baseProblem.field}: ${baseProblem.message}): the public site answers 503.${config.production ? "" : ` ${CHECK_BASE_THEME}`}`,
      );
    }
    // The bundled plugins take over what the core used to define (ADR 0045).
    await adoptBundledDefinitions({
      database,
      discovered: discoveredPlugins,
      disabled: new Set(site.plugins.disabled),
      log: (message) => logger.info(message),
    });
    const definitions = site;
    // Installed plugins' content types: their slugs are theirs from the boot (ADR 0044).
    const pluginDefinitions = new Map<string, PluginDefinitionSet>();
    for (const record of await listPlugins(database)) {
      if (record.status === "uninstalled") continue;
      const found = discoveredPlugins.find((plugin) => plugin.name === record.name);
      if (found?.manifest == null || found.problem !== null) continue;
      pluginDefinitions.set(record.name, {
        collections: found.manifest.collections,
        taxonomies: found.manifest.taxonomies,
        singletons: found.manifest.singletons,
      });
    }
    registry = await createSchemaRegistry({
      database,
      pluginDefinitions,
      collections: definitions.collections,
      singletons: definitions.singletons,
      taxonomies: definitions.taxonomies,
      confirmDestructive: config.confirmDestructive,
      logger,
      searchLabelsInBackground: true,
      changes,
    });
    // Rich text is checked against the base nodes and marks (ADR 0022), not only its shape.
    const content = options.content ?? createBaseContentRegistry();
    // Before serving: until it has run, media used in older documents could be deleted.
    await registry.indexContentMedia({ content });
    // Search labels catch up while the site serves: until then `q` finds
    // entries by their slug. A run cut short resumes at the next boot.
    const labels = registry.updateSearchLabels().catch((error: unknown) => {
      logger.warn(
        `Search labels were not updated: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    await checkSecrets(settingsService, encryption, logger);
    // A Reading combination of cms.config.ts that is not applied (ADR 0027).
    const reading = await readReadingSettings((key) => settingsService.value(key));
    await recordSiteNotices(
      sessionOf(database),
      "reading",
      await readingNotices(
        sessionOf(database),
        reading,
        (key) => settings.isLocked(key),
        registryNow(),
      ),
      (message) => logger.warn(message),
    );
    const configService = createConfigService({
      database,
      registry,
      settings,
      capabilities,
      env,
      encryption: encryptionKey,
      effects,
      effectOf: (key) =>
        patternSettingEffect(registryNow, key) ?? mediaSettingEffect(database, settings, key),
      renamedSettings: RENAMED_SETTINGS,
      changes,
    });
    // Media uploaded before `filename_search` existed, so `q` finds them.
    await fillMediaSearchNames(sessionOf(database));
    // Uploads left by a process that stopped mid-upload (ADR 0023).
    const tempDir = join(resolve(config.CMS_DATA_DIR), "tmp");
    const stale = await removeStaleTempFiles(tempDir);
    if (stale > 0) logger.warn(`Removed ${stale} temporary upload files left from an earlier run`);
    // `sharp` is optional (ADR 0023): without it, images are stored unprocessed.
    const images = options.images === undefined ? await loadImageProcessor() : options.images;
    if (images === null) {
      logger.warn(
        "Media processing is unavailable: sharp is not installed for this platform. Images are stored without dimensions and keep their EXIF metadata (GPS included); install sharp and run `cms media process`.",
      );
    }
    const storage = storageFromConfig(site.storage, {
      uploadsDir: config.CMS_UPLOADS_DIR,
      env,
      baseUrl: config.baseUrl,
    });
    // Read before anything starts: a missing credential stops the boot, as the media's does.
    const backupStorage =
      site.backups === null || sqliteFileOf(database) === null
        ? null
        : (options.backupStorage ?? backupStorageFromConfig(site.backups.storage, env));
    const media = createMediaService({
      database,
      registry,
      capabilities,
      tempDir,
      images,
      storage,
      limits: () => mediaLimitsOf(settingsService, config.CMS_MAX_UPLOAD_BYTES),
      logger: { warn: (message, details) => logger.warn(message, details) },
      changes,
      settingReferences: (id) =>
        mediaSettingReferences(settings, (key) => settingsService.value(key), id),
    });
    // The site's mail (ADR 0059): without `mail` in cms.config.ts, nothing is sent.
    const mail = createMailService({
      database,
      transport:
        site.mail === null
          ? null
          : (options.mailTransport ?? createSmtpTransport(site.mail, { env })),
      settings: site.mail,
      siteName: async () => {
        const name = await settingsService.value("siteName");
        return typeof name === "string" && name.trim() !== "" ? name : "Site";
      },
      log: (level, message) => logger[level](message),
    });
    const hooks = createHooks({
      logger: {
        error: (message, details) => (logger.error ?? console.error)(message, details),
        warn: (message) => logger.warn(message),
      },
    });
    const entries = createEntriesService({
      database,
      registry,
      capabilities,
      hooks,
      content,
      templates: (collection) => themes.namedTemplates(collection).map(({ name }) => name),
      changes,
    });
    // Plugins are read without running their code; the active ones load now (ADR 0033).
    // The page cache is made below; a plugin's change empties it (its blocks render otherwise).
    let pluginsChanged = (): void => {};
    let invalidatePages = (_tags: readonly string[]): void => {};
    const plugins = createPlugins({
      database,
      discovered: discoveredPlugins,
      settings: settingsService,
      capabilities,
      entries,
      media,
      respond: {
        entry: entryResponder({ entries, users }),
        media: mediaResponder({ media, users }),
      },
      content,
      mail,
      definitions: registry.plugins,
      changed: () => pluginsChanged(),
      invalidatePages: (tags) => invalidatePages(tags),
      entryPath: async (id) =>
        publicEntryPath(
          sessionOf(database),
          id,
          await readReadingSettings((key) => settingsService.value(key)),
          registryNow(),
        ),
      changes,
      safeMode: config.CMS_SAFE_MODE !== undefined,
      required: new Set(REQUIRED_PLUGINS),
      confirmDestructive: config.confirmDestructive,
      disabled: new Set(site.plugins.disabled),
      timeoutMs: options.pluginTimeoutMs,
      snapshotDirectory: join(dataDir, "snapshots"),
      uploads: {
        store: packages,
        allowed: site.plugins.allowUploads,
        coreVersion: CMS_VERSION,
        registerSettings: (plugin) => {
          if (plugin.name !== null) {
            settings.define(plugin.name, pluginSettingDefinitions([plugin]));
          }
        },
      },
      log: (level, message) =>
        level === "error"
          ? (logger.error ?? console.error)(message, undefined)
          : logger[level](message),
    });
    cspBound = (key) => plugins.cspSettingBound(key);
    fetchHostBound = (key) => plugins.fetchHostSettingBound(key);
    if (plugins.safeMode) {
      logger.warn("Safe mode (CMS_SAFE_MODE): only the bundled plugins are loaded");
    }
    await plugins.boot();
    // After the plugins: on a new site, their content types exist from here.
    reportDefinitions(registry, logger);
    await checkConfigFolder(registry, config.CMS_CONFIG_DIR, config.CMS_CONFIG_FILE);
    // Plugins' jobs run in this process, taken with a lease (ADR 0041).
    const jobRunner = createJobRunner({
      database,
      plugins: () => plugins.runningJobs(),
      core: { [MAIL_JOB]: (job, signal) => mail.deliver(job, signal) },
      ...(options.jobPollMs === undefined ? {} : { pollMs: options.jobPollMs }),
      log: (level, message) =>
        level === "error"
          ? (logger.error ?? console.error)(message, undefined)
          : logger[level](message),
    });
    jobRunner.start();
    // Queued messages hold personal data: past their time they are deleted, dead or not.
    const purgeMail = () =>
      void mail
        .purge()
        .catch((error: unknown) =>
          logger.warn(`The queued messages could not be purged: ${String(error)}`),
        );
    purgeMail();
    const mailPurge = setInterval(purgeMail, 60 * 60 * 1000);
    mailPurge.unref();
    const terms = createTermsService({ database, registry, capabilities, changes });
    const menus = createMenusService({ database, registry, capabilities, changes });
    const singletons = createSingletonsService({
      database,
      registry,
      capabilities,
      content,
      changes,
    });
    // The starter's sample content (ADR 0063): undone at boot when its load was cut short.
    const sampleContent = createSampleContent({
      siteDir: config.CMS_SITE_DIR,
      locale: async () => String(await settingsService.value(DEFAULT_LOCALE_SETTING)),
      log: { info: (m) => logger.info(m), warn: (m) => logger.warn(m) },
      loader: (readPackFile) =>
        createContentPackLoader({
          database,
          entries,
          terms,
          media,
          menus,
          singletons,
          settings: settingsService,
          storage,
          readFile: readPackFile,
          definitions: () => packDefinitions(registryNow(), content, plugins, themes.active()),
        }),
    });
    // Pages for visitors without a session, dropped by what each change touches.
    const pageCache = createPageCache(createMemoryPageCacheStore({ maxBytes: site.cacheMaxBytes }));
    const dimensions = createDimensions({
      running: () => plugins.runningDimensions(),
      warn: (message) => logger.warn(message),
    });
    // `/` with nothing to show (ADR 0046): told in System and Reading, again after each change.
    const readingNow = () => readReadingSettings((key) => settingsService.value(key));
    const frontPageAfter = async (
      removed: readonly { kind: "collection" | "taxonomy"; slug: string }[],
    ) =>
      frontPageShows(sessionOf(database), await readingNow(), rolesWithout(registryNow(), removed));
    const recheckFrontPage = () => {
      void (async () => {
        const session = sessionOf(database);
        await recordSiteNotices(
          session,
          FRONT_PAGE_NOTICES,
          await frontPageNotices(session, await readingNow(), registryNow()),
        );
      })().catch((error: unknown) => {
        logger.warn(
          `The front page was not checked: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    };
    pluginsChanged = () => {
      dimensions.clear();
      pageCache.clear();
      recheckFrontPage();
    };
    themeChanged = () => pageCache.clear();
    invalidatePages = (tags) => pageCache.invalidateTags(tags);
    await recordSiteNotices(
      sessionOf(database),
      FRONT_PAGE_NOTICES,
      await frontPageNotices(sessionOf(database), await readingNow(), registryNow()),
    );
    changes.listen((name, event) => {
      if (
        name === "settings:changed" ||
        name === "entries:changed" ||
        name === "definitions:changed"
      ) {
        recheckFrontPage();
      }
      const dropped = pageInvalidation(name, event);
      if (dropped === "clear") pageCache.clear();
      else if (dropped !== null) pageCache.invalidateTags(dropped);
    });
    const auth = createAuth({
      database,
      secret: config.CMS_AUTH_SECRET,
      baseUrl: config.baseUrl,
      https: config.https,
    });
    const renderErrors = createRenderErrorLog();
    const formDrops = createFormDropLog();
    const unknownTypes = createUnknownTypeLog();
    const pageNotices = createPageNoticeLog();
    const publicSite = createPublicSite({ database, registry, entries, settings: settingsService });
    const templateData = createTemplateData({
      database,
      registry,
      entries,
      singletons,
      terms,
      menus,
      media,
      content,
      respond: entryResponder({ entries, users }),
      locale: () => publicSite.locale(),
    });
    // Files of a bucket's public URL or a CDN: both policies allow their images.
    const mediaOrigin = mediaOriginOf(site.storage);
    const { app, routes } = createApp({
      system: {
        since: started,
        migrationCopy: () => readMigrationCopy(database),
        themes,
        renderErrors,
        formDrops,
        unknownTypes,
        pageNotices,
        // The theme's query notices are computed when read: a definition change shows at once.
        notices: async () => {
          const active = themes.active();
          return [
            ...(await readSiteNotices(sessionOf(database))),
            ...(active === null ? [] : themeQueryNotices(active, registry)),
            ...(await lostSecretNotices({ database, settings: settingsService, plugins })),
          ];
        },
        dismissLostSecret: (key) => dismissLostSecret(database, key),
        backups: {
          scheduled: () => backups,
          problem: site.backups !== null && sqliteFileOf(database) === null ? "postgres" : null,
        },
        templateCounts: () => countEntryTemplates(sessionOf(database)),
        menuLocations: async () =>
          (await listMenuLocations(sessionOf(database))).map(({ location }) => location),
        pageCache,
        log: (message) => logger.info(message),
        safeMode: plugins.safeMode,
        jobs: {
          list: async () => (await listJobs(database)).map((job) => jobView(job)),
          async retry(id) {
            if (!(await retryJob(database, id, new Date()))) return null;
            const job = await getJob(database, id);
            return job === null ? null : jobView(job);
          },
        },
      },
      plugins: { plugins, allowUploads: site.plugins.allowUploads, frontPage: frontPageAfter },
      mail: {
        async status() {
          const jobs = await listJobsNamed(database, MAIL_JOB, 100_000);
          const smtp = site.mail;
          return {
            transport:
              smtp === null
                ? null
                : {
                    host: smtp.host,
                    port: smtp.port,
                    secure: smtp.secure,
                    auth:
                      smtp.auth === undefined
                        ? null
                        : {
                            user: smtp.auth.user.$env,
                            password: smtp.auth.pass.$env,
                            set: [smtp.auth.user.$env, smtp.auth.pass.$env].every(
                              (name) => (env[name] ?? "") !== "",
                            ),
                          },
                    from: { address: smtp.from.address, name: smtp.from.name ?? null },
                    maxPerHour: smtp.maxPerHour,
                  },
            queue: {
              pending: jobs.filter((job) => job.status === "pending").length,
              dead: jobs.filter((job) => job.status === "dead").length,
            },
          };
        },
        sendTest: (to) =>
          mail.sendNow({
            to: [to],
            subject: "A test message from your site",
            text: "Your site sent this message from Settings › Email. If you are reading it, your site can send email.\n",
          }),
      },
      auth,
      users,
      entries,
      terms,
      menus,
      singletons,
      media,
      hooks,
      registry,
      capabilities,
      config: configService,
      settings: settingsService,
      encryption: () => encryption.key !== null,
      sampleContent,
      install: {
        installer,
        dev: config.CMS_DEV === "1",
        hasUsers: async () => (await countUsers(sessionOf(database))) > 0,
        ensureEncryptionKey() {
          if (encryption.key !== null) return;
          Object.assign(encryption, createKeyFile(config.CMS_DATA_DIR));
          logger.info(
            `Created the encryption key file ${encryption.file}; back it up with the database`,
          );
        },
      },
      configDir: resolve(config.CMS_CONFIG_DIR),
      baseUrl: config.baseUrl,
      health: () => pingDatabase(database),
      maxUploadBytes: config.CMS_MAX_UPLOAD_BYTES,
      maxJsonBytes: config.CMS_MAX_JSON_BYTES,
      logger: { error: (message, error) => (logger.error ?? console.error)(message, error) },
      // A structured logger writes the access log; a plain one (tests, the CLI) does not.
      accessLog:
        "request" in logger && typeof logger.request === "function"
          ? {
              request: (entry) => (logger as StructuredLogger).request(entry),
              fullIp: config.CMS_LOG_FULL_IP === "1",
            }
          : undefined,
      strict: !config.production,
      clientIp: options.clientIp ?? createClientIp(trustedProxies),
      admin: {
        dir: options.adminDir === undefined ? defaultAdminDir() : options.adminDir,
        mediaOrigin,
      },
      public: {
        site: publicSite,
        theme: () => themes.active(),
        assets: createSiteAssets({
          theme: () => themes.active(),
          overrides: (theme) => settingsService.value(themeTokensSettingKey(theme)),
          plugins: () => plugins.runningAssets(),
          setting: (key) => settingsService.value(key),
          warn: (message) => logger.warn(message),
        }),
        unavailableHint,
        mediaOrigin,
        renderErrors,
        data: templateData,
        unknownTypes,
        pageNotices,
        onRendered: options.onRendered,
        sitemapMaxUrls: options.sitemapMaxUrls,
        icons: createSiteIcons({
          icon: () => settingsService.value("site.icon"),
          media,
          images,
          tempDir,
          warn: (message) => logger.warn(message),
        }),
        cache: pageCache,
        visitor: createVisitorReader({
          auth,
          secret: config.CMS_AUTH_SECRET,
          https: config.https,
          capabilities,
          sessionCookies: sessionCookieNames(),
        }),
        warn: (message) => logger.warn(message),
        blockRenders: () => plugins.blockRenders(),
        blockLoaders: () => plugins.blockLoaders(),
        dimensions,
        redirect: (path) => plugins.redirect(path),
        head: pluginHead({
          running: () => plugins.runningRoutes(),
          warn: (message) => logger.warn(message),
        }),
      },
    });
    const backups =
      backupStorage === null || site.backups === null
        ? null
        : createScheduledBackups({
            config: site.backups,
            database,
            storage: backupStorage,
            source: () => backupSourceOf(server),
            tmpDir: join(resolve(config.CMS_DATA_DIR), "tmp"),
            log: (message) => logger.info(message),
            startupDelayMs: options.backupStartupDelayMs,
          });
    // A failure stays shown until a backup succeeds; without `backups` there is nothing to show.
    if (site.backups === null || backupStorage === null) {
      await recordSiteNotices(
        sessionOf(database),
        BACKUP_NOTICE_SOURCE,
        site.backups === null
          ? []
          : [
              {
                code: "backups_unavailable",
                subject: "backups",
                message:
                  "cms.config.ts sets backups, but the database is Postgres: back it up with pg_dump.",
              },
            ],
      );
    }
    const server: Server = {
      app,
      host,
      routes,
      database,
      capabilities,
      hooks,
      entries,
      menus,
      auth,
      users,
      registry,
      media,
      settings: settingsService,
      config: configService,
      configDir: resolve(config.CMS_CONFIG_DIR),
      dataDir: resolve(config.CMS_DATA_DIR),
      uploadsDir: resolve(config.CMS_UPLOADS_DIR),
      siteConfigFile: resolve(config.CMS_CONFIG_FILE),
      siteEnvironment: environmentNamesOf(site),
      storage,
      encryption,
      renderErrors,
      unknownTypes,
      pageNotices,
      themes,
      plugins,
      pageCache,
      changes,
      backups,
      close: async () => {
        for (const watcher of themeWatchers) watcher.close();
        clearInterval(mailPurge);
        await backups?.stop();
        await jobRunner.stop();
        await plugins.stop();
        await labels;
        await registryNow().settled();
        await database.close();
        moduleHooks?.deregister();
      },
    };
    await sampleContent.recover();
    backups?.start();
    return server;
  } catch (error) {
    moduleHooks?.deregister();
    await database.close();
    throw error;
  }
}

/**
 * The first admin: from `CMS_ADMIN_EMAIL` and `CMS_ADMIN_PASSWORD` when set,
 * otherwise from the web installer, whose token is printed here (ADR 0024).
 */
async function bootstrapAdmin(
  config: ServerConfig,
  database: Database,
  users: UsersService,
  installer: Installer,
  logger: Logger,
): Promise<void> {
  const { CMS_ADMIN_EMAIL: email, CMS_ADMIN_PASSWORD: password } = config;
  if (email !== undefined && password !== undefined) {
    const result = await users.bootstrapAdmin({ email, password });
    if (result.status === "created") {
      logger.info(`Created the first admin: ${result.user.email}`);
      logger.warn("Remove CMS_ADMIN_PASSWORD from the environment now that the admin exists");
    }
    return;
  }
  if ((await countUsers(sessionOf(database))) > 0) return;
  const { token, expiresAt } = installer.start();
  (logger.installLink ?? logger.warn).call(
    logger,
    `No users yet. Install the site at ${config.baseUrl}/admin/install#token=${token} (the link works until ${expiresAt.toISOString()} or the next restart), or set CMS_ADMIN_EMAIL and CMS_ADMIN_PASSWORD and restart`,
  );
}

/**
 * A definition in code and in the config folder is a boot error that names
 * both places (ADR 0010).
 */
async function checkConfigFolder(
  registry: SchemaRegistry,
  directory: string,
  codeFile: string,
): Promise<void> {
  const conflicts: string[] = [];
  for (const { kind, slug, path } of await slugsInConfigFolder(directory)) {
    const registered =
      kind === "collection"
        ? registry.collections.get(slug)
        : kind === "singleton"
          ? registry.singletons.get(slug)
          : registry.taxonomies.get(slug);
    if (registered?.source === "code") {
      conflicts.push(
        `the ${kind} "${slug}" is defined in ${codeFile} and in ${join(directory, path)}`,
      );
    } else if (registered?.source === "plugin") {
      conflicts.push(
        `the ${kind} "${slug}" belongs to the plugin "${registered.owner}" and is also in ${join(directory, path)}`,
      );
    }
  }
  if (conflicts.length > 0) {
    throw new Error(
      `Definitions in code or plugins and in the config folder: ${conflicts.join("; ")}. Keep each one in a single place.`,
    );
  }
}

/**
 * The media limits in use: the settings `media.*` (ADR 0025), read on each
 * upload, never above the hard limit (a value stored before it was lowered).
 */
async function mediaLimitsOf(settings: SettingsService, hardLimit: number): Promise<MediaLimits> {
  return {
    maxBytes: Math.min((await settings.value("media.maxBytes")) as number, hardLimit),
    allowedMimeTypes: (await settings.value("media.allowedMimeTypes")) as string[],
    pdfDisposition: (await settings.value("media.pdfDisposition")) as "attachment" | "inline",
  };
}

/** The settings of `cms.config.ts` are checked by the registry; its issues name the file. */
/** Uploaded packages that `cms.config.ts` (or the core) also declares: the config wins (ADR 0044). */
function ignoredUploads(
  packages: PackageStore,
  themes: readonly DiscoveredTheme[],
  plugins: readonly DiscoveredPlugin[],
): SiteNotice[] {
  const declared = (kind: "plugin" | "theme", name: string) =>
    kind === "plugin"
      ? plugins.some((plugin) => plugin.name === name && !plugin.uploaded)
      : themes.some((theme) => theme.name === name && !theme.uploaded);
  const names = new Set(
    (["plugin", "theme"] as const).flatMap((kind) =>
      packages
        .versions(kind)
        .filter((version) => declared(kind, version.name))
        .map((version) => `${kind}\n${version.name}`),
    ),
  );
  return [...names].map((key) => {
    const [kind = "", name = ""] = key.split("\n");
    return {
      code: "package_upload_ignored",
      subject: `${kind}:${name}`,
      message: `${name} is declared in cms.config.ts and was also uploaded: the site uses the one of cms.config.ts; the uploaded versions are kept, unused, with their data`,
    };
  });
}

function lockedSettings(file: string, create: () => SettingsRegistry): SettingsRegistry {
  try {
    return create();
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    const problems = error.issues.map((issue) => `- ${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid settings in ${file}:\n${problems.join("\n")}`, { cause: error });
  }
}

/**
 * Secret settings are read when used (ADR 0010, ADR 0025). A required one
 * without a usable value stops the boot; an optional one is a warning. An
 * encrypted value that cannot be read is never treated as empty.
 */
async function checkSecrets(
  settings: SettingsService,
  encryption: EncryptionKeyState,
  logger: Logger,
): Promise<void> {
  const missing = (await settings.secrets()).filter((status) => !status.available);
  const describe = (s: SecretStatus) =>
    s.error !== null
      ? `"${s.key}" (${s.error})`
      : s.env === null
        ? `"${s.key}" (not configured)`
        : `"${s.key}" (${s.env} is not set)`;
  const required = missing.filter((s) => s.required);
  if (required.length > 0) {
    throw new Error(
      `Required secret settings without a usable value: ${required.map(describe).join(", ")}`,
    );
  }
  for (const status of missing) {
    logger.warn(`The secret setting ${describe(status)} is not available; what uses it will fail`);
  }
  if (missing.some((s) => s.error !== null) && encryption.source === null) {
    logger.warn(
      `Encrypted secrets need their key: set CMS_ENCRYPTION_KEY or restore ${encryption.file}`,
    );
  }
}

/** Notices about the definitions: what is no longer served, and shared URL patterns. */
function reportDefinitions(registry: SchemaRegistry, logger: Logger): void {
  for (const { kind, slug } of registry.detached()) {
    logger.warn(
      `The ${kind} "${slug}" is no longer defined in code: its content is kept but not served`,
    );
  }
  const shared = sharedRoutePatterns(
    registry.collections.list().map(({ collection }) => ({
      slug: collection.slug,
      pattern: routePatternOf(collection),
    })),
  );
  for (const { pattern, collections } of shared) {
    logger.info(
      `Collections ${collections.join(", ")} share the URL pattern ${pattern}; a URL already taken gets a suffix or is refused when publishing`,
    );
  }
}

/** The build of `@coreleaf/admin`, which ships with the server (ADR 0018). */
function defaultAdminDir(): string | null {
  try {
    return join(
      dirname(fileURLToPath(import.meta.resolve("@coreleaf/admin/package.json"))),
      "dist",
    );
  } catch {
    return null;
  }
}

/** A job as System shows it (ADR 0041): running while a runner holds its lease. */
function jobView(job: JobRecord, now: Date = new Date()): Job {
  const leased = job.leaseExpiresAt !== null && job.leaseExpiresAt > now;
  return {
    id: job.id,
    plugin: job.plugin,
    name: job.name,
    status: job.status === "dead" ? "dead" : leased ? "running" : "pending",
    recurring: job.everyMs !== null,
    runAt: job.runAt.toISOString(),
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    lastError: job.lastError,
  };
}

/** What a content pack is checked against: the site's definitions, blocks and active theme. */
function packDefinitions(
  registry: SchemaRegistry,
  content: ContentRegistry,
  plugins: Plugins,
  theme: ActiveTheme | null,
): PackDefinitions {
  const loaders = plugins.blockLoaders();
  const blocks = new Map<string, { attrs: BlockAttr[]; loads: boolean }>();
  for (const installed of plugins.installedBlocks()) {
    if (!installed.running) continue;
    for (const [name, block] of Object.entries(installed.blocks)) {
      const type = blockType(installed.namespace, name);
      blocks.set(type, { attrs: block.attrs, loads: loaders.has(type) });
    }
  }
  return {
    collections: registry.collections.list().map((r) => r.collection),
    taxonomies: registry.taxonomies.list().map((r) => r.taxonomy),
    singletons: registry.singletons.list().map((r) => r.singleton),
    content,
    blocks,
    theme:
      theme === null
        ? { name: "", settings: [], menuLocations: [] }
        : {
            name: theme.name,
            settings: theme.manifest.settings,
            menuLocations: Object.keys(theme.manifest.menuLocations),
          },
    now: new Date(),
  };
}
