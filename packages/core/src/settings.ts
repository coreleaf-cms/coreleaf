import {
  type Database,
  deleteSetting,
  entryRecord,
  readSetting,
  type Session,
  sessionOf,
  transaction,
  writeSetting,
} from "@coreleaf/db";
import {
  BASE_THEME,
  type Capability,
  DEFAULT_MAP_URL_TEMPLATE,
  DEFAULT_PER_PAGE,
  EnvNameSchema,
  FRONT_PAGE_INDEX,
  isSecretRef,
  MEDIA_MIME_TYPES,
  pluginOfSettingKey,
  readingIssues,
  SiteSettingsSchema,
  themeOfSettingKey,
  themeOfTokensSettingKey,
} from "@coreleaf/schema";
import type { z } from "zod";
import {
  type AccessOptions,
  type Actor,
  type CapabilityRegistry,
  createCapabilityRegistry,
} from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import {
  DecryptionError,
  decryptSecret,
  type EncryptionKey,
  encryptSecret,
  isEncryptedValue,
} from "./encryption.ts";
import { CmsError, MigrationError, ValidationError, type ValidationIssue } from "./errors.ts";
import { DEFAULT_LOCALE_SETTING, ENABLED_LOCALES_SETTING, FALLBACK_LOCALE } from "./locales.ts";
import { DEFAULT_MAX_UPLOAD_BYTES } from "./media.ts";
import { notFrontPageMessage } from "./reading.ts";
import { zodIssues } from "./values.ts";

/**
 * A secret setting (ADR 0010, ADR 0025). Its value is never returned or
 * exported. It is a `{ "$env": "NAME" }` reference to a variable, or a value
 * entered in the admin and stored encrypted.
 */
export interface SecretOptions {
  /** A missing value stops the boot; otherwise it is a warning. */
  required: boolean;
  /** The variable name suggested when the setting has no reference yet. */
  env: string;
}

/** A site setting stored in `cms_settings` and exported to `config/settings.json`. */
export interface SettingDefinition {
  key: string;
  /** Checks a plain value. Secret settings take a `{ "$env" }` reference instead. */
  schema: z.ZodType;
  /**
   * Reads a stored value, when that must be more lenient than `schema`: a
   * theme's tokens are written against its current tokens, but read (and
   * exported, and imported) by the grammar alone, so an override its theme
   * no longer accepts stays stored and comes back if it does again (ADR 0030).
   */
  read?: z.ZodType | undefined;
  /** Used when the setting is not stored, and written to the export, so files carry explicit values. */
  default?: unknown;
  /**
   * `false` when the default comes from the site's code (`defaultTheme`, ADR
   * 0064): an unstored value is left out of the export, so the files never
   * turn that default into a choice, nor differ when it changes.
   */
  exportDefault?: false | undefined;
  secret?: SecretOptions | undefined;
  /**
   * A capability that may change this setting besides `settings:manage`,
   * through the same service: `theme:manage` for the theme and its tokens.
   */
  capability?: Capability | undefined;
  /**
   * The value is the id of an image of the media library, or `null`: the site's
   * logo, a theme's image setting (ADR 0058, amended). Its use counts as a use
   * of the file, and an id the library does not have gives a notice.
   */
  media?: true | undefined;
}

export interface SettingsRegistry {
  get(key: string): SettingDefinition | undefined;
  /** By key, so exports are stable. */
  list(): SettingDefinition[];
  /** Set in `cms.config.ts`: read-only in the admin, not exported, not imported. */
  isLocked(key: string): boolean;
  /** The value `cms.config.ts` gives a locked setting, checked; `undefined` when not locked. */
  lockedValue(key: string): unknown;
  /** Checks a value for a setting: its schema, or a `{ "$env" }` reference for a secret. */
  parse(key: string, value: unknown): unknown;
  /**
   * Replaces the settings a plugin, or a theme's tokens, declares: a package
   * uploaded or updated without a restart brings its own (ADR 0044). Every
   * key must belong to `owner`; its other settings are removed.
   */
  define(owner: string, definitions: readonly SettingDefinition[]): void;
}

export interface SettingsRegistryOptions {
  /** Settings besides the built-in ones (plugins, from phase 4; tests). */
  definitions?: readonly SettingDefinition[] | undefined;
  /** The settings `cms.config.ts` sets, by key. They are checked here. */
  locked?: Readonly<Record<string, unknown>> | undefined;
  /**
   * The server's hard upload limit (`CMS_MAX_UPLOAD_BYTES`): `media.maxBytes`
   * can never be above it. Default: no limit besides the setting's own.
   */
  maxUploadBytes?: number | undefined;
  /** `cms.config.ts` `defaultTheme` (ADR 0064): the default of `theme.active`. */
  defaultTheme?: string | undefined;
}

const SITE_SETTINGS = SiteSettingsSchema.shape;

/** The settings of the core (ADR 0012, ADR 0024). */
export const BUILT_IN_SETTINGS: readonly SettingDefinition[] = [
  { key: "siteName", schema: SITE_SETTINGS.siteName },
  { key: "site.tagline", schema: SITE_SETTINGS["site.tagline"], default: "" },
  { key: "site.timeZone", schema: SITE_SETTINGS["site.timeZone"], default: "UTC" },
  { key: "site.logo", schema: SITE_SETTINGS["site.logo"], default: null, media: true },
  { key: "site.icon", schema: SITE_SETTINGS["site.icon"], default: null, media: true },
  { key: "site.social", schema: SITE_SETTINGS["site.social"], default: [] },
  { key: DEFAULT_LOCALE_SETTING, schema: SITE_SETTINGS.defaultLocale, default: FALLBACK_LOCALE },
  {
    key: ENABLED_LOCALES_SETTING,
    schema: SITE_SETTINGS.enabledLocales,
    default: [FALLBACK_LOCALE],
  },
  {
    key: "media.maxBytes",
    schema: SITE_SETTINGS["media.maxBytes"],
    default: DEFAULT_MAX_UPLOAD_BYTES,
  },
  {
    key: "media.allowedMimeTypes",
    schema: SITE_SETTINGS["media.allowedMimeTypes"],
    default: [...MEDIA_MIME_TYPES],
  },
  {
    key: "media.pdfDisposition",
    schema: SITE_SETTINGS["media.pdfDisposition"],
    default: "attachment",
  },
  {
    key: "reading.frontPage",
    schema: SITE_SETTINGS["reading.frontPage"],
    default: FRONT_PAGE_INDEX,
  },
  { key: "reading.postsPage", schema: SITE_SETTINGS["reading.postsPage"], default: null },
  { key: "reading.perPage", schema: SITE_SETTINGS["reading.perPage"], default: DEFAULT_PER_PAGE },
  {
    key: "reading.discourageSearchEngines",
    schema: SITE_SETTINGS["reading.discourageSearchEngines"],
    default: false,
  },
  {
    key: "maps.urlTemplate",
    schema: SITE_SETTINGS["maps.urlTemplate"],
    default: DEFAULT_MAP_URL_TEMPLATE,
  },
  {
    key: "theme.active",
    schema: SITE_SETTINGS["theme.active"],
    default: BASE_THEME,
    capability: "theme:manage",
  },
];

/** `media.maxBytes` below the server's hard limit, and its default too. */
function withUploadLimit(definition: SettingDefinition, limit: number): SettingDefinition {
  return {
    ...definition,
    schema: SITE_SETTINGS["media.maxBytes"].max(
      limit,
      `The server accepts files up to ${limit} bytes (CMS_MAX_UPLOAD_BYTES)`,
    ),
    default: Math.min(DEFAULT_MAX_UPLOAD_BYTES, limit),
  };
}

const SETTING_KEY = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*$/;

/**
 * The settings of the site. A value set in `cms.config.ts` that is not a
 * setting, does not satisfy its schema, or gives a secret by value fails here,
 * with paths under `["settings", key]`.
 */
export function createSettingsRegistry(options: SettingsRegistryOptions = {}): SettingsRegistry {
  const definitions = new Map<string, SettingDefinition>();
  const builtIn = BUILT_IN_SETTINGS.map((definition) => {
    if (definition.key === "media.maxBytes" && options.maxUploadBytes !== undefined) {
      return withUploadLimit(definition, options.maxUploadBytes);
    }
    if (definition.key === "theme.active" && options.defaultTheme !== undefined) {
      return { ...definition, default: options.defaultTheme, exportDefault: false as const };
    }
    return definition;
  });
  for (const definition of [...builtIn, ...(options.definitions ?? [])]) {
    // A theme's token overrides and settings, and a plugin's settings, are keyed by its package name (ADR 0030, ADR 0039, ADR 0058).
    if (
      !SETTING_KEY.test(definition.key) &&
      themeOfTokensSettingKey(definition.key) === null &&
      themeOfSettingKey(definition.key) === null &&
      pluginOfSettingKey(definition.key) === null
    ) {
      throw new Error(`Invalid setting key "${definition.key}": use camelCase, dot-separated`);
    }
    if (definitions.has(definition.key)) {
      throw new Error(`The setting "${definition.key}" is defined twice`);
    }
    if (
      definition.secret !== undefined &&
      !EnvNameSchema.safeParse(definition.secret.env).success
    ) {
      throw new Error(`The secret setting "${definition.key}" suggests an invalid variable name`);
    }
    definitions.set(definition.key, definition);
  }
  let sorted = [...definitions.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const ownerOf = (key: string): string | null =>
    pluginOfSettingKey(key)?.plugin ??
    themeOfTokensSettingKey(key) ??
    themeOfSettingKey(key)?.theme ??
    null;

  function parse(key: string, value: unknown): unknown {
    const definition = definitions.get(key);
    if (definition === undefined) throw ValidationError.at([key], `Unknown setting "${key}"`);
    if (definition.secret !== undefined) {
      if (!isSecretRef(value)) throw new SecretValueError(key);
      return value;
    }
    const result = definition.schema.safeParse(value);
    if (!result.success) throw new ValidationError(zodIssues(result.error, value, [key]));
    return result.data;
  }

  const locked = new Map<string, unknown>();
  const issues: ValidationIssue[] = [];
  for (const [key, value] of Object.entries(options.locked ?? {}).sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (definitions.get(key)?.secret !== undefined && !isSecretRef(value)) {
      issues.push({
        path: ["settings", key],
        message: `"${key}" is a secret, and cms.config.ts goes to version control: give it as { "$env": "NAME" }, never by value`,
      });
      continue;
    }
    try {
      locked.set(key, parse(key, value));
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      issues.push(
        ...error.issues.map((issue) => ({ ...issue, path: ["settings", ...issue.path] })),
      );
    }
  }
  if (issues.length > 0) throw new ValidationError(issues);

  function define(owner: string, owned: readonly SettingDefinition[]): void {
    for (const definition of owned) {
      if (ownerOf(definition.key) !== owner) {
        throw new Error(`The setting "${definition.key}" does not belong to "${owner}"`);
      }
    }
    for (const key of [...definitions.keys()]) if (ownerOf(key) === owner) definitions.delete(key);
    for (const definition of owned) definitions.set(definition.key, definition);
    sorted = [...definitions.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  }

  return {
    get: (key) => definitions.get(key),
    list: () => [...sorted],
    isLocked: (key) => locked.has(key),
    lockedValue: (key) => locked.get(key),
    parse,
    define,
  };
}

/** A secret given by value where only a `{ "$env" }` reference is accepted. */
export class SecretValueError extends ValidationError {
  constructor(key: string) {
    super([
      {
        path: [key],
        message: `The setting "${key}" is a secret: give it as { "$env": "NAME" }, never by value`,
      },
    ]);
  }
}

/** A secret that has no usable value, raised when the setting is used. */
export class SecretUnavailableError extends CmsError {
  readonly key: string;
  readonly env: string | null;

  constructor(key: string, env: string | null, message?: string) {
    super(
      "secret_unavailable",
      message ??
        (env === null
          ? `The secret setting "${key}" is not configured`
          : `The secret setting "${key}" needs the environment variable ${env}, which is not set`),
    );
    this.key = key;
    this.env = env;
  }
}

/** Where a secret setting stands. Never its value. */
export interface SecretStatus {
  key: string;
  /** `env`: a `{ "$env" }` reference; `encrypted`: entered in the admin; `null`: not configured. */
  source: "env" | "encrypted" | null;
  /** The variable of an `env` secret. */
  env: string | null;
  required: boolean;
  locked: boolean;
  /** Whether the CMS can read the value now. */
  available: boolean;
  /**
   * Why an encrypted value cannot be read: no key, another key, or damaged
   * data. An error, never treated as an empty value (ADR 0025).
   */
  error: string | null;
}

export type Environment = Readonly<Record<string, string | undefined>>;

/** The encryption key, or a function that gives the current one (the installer creates it). */
export type EncryptionKeySource = EncryptionKey | null | (() => EncryptionKey | null);

/** What the CMS needs to read secrets: the environment and the encryption key. */
export interface SecretSources {
  env: Environment;
  encryption?: EncryptionKeySource | undefined;
}

/** The encryption key in use now. */
export function encryptionKeyOf(source: EncryptionKeySource | undefined): EncryptionKey | null {
  return typeof source === "function" ? source() : (source ?? null);
}

/**
 * The value of a secret, and where it stands. A `{ "$env" }` set in
 * `cms.config.ts` takes precedence over the stored value.
 */
async function resolveSecret(
  session: Session,
  settings: SettingsRegistry,
  definition: SettingDefinition & { secret: SecretOptions },
  sources: SecretSources,
): Promise<{ status: SecretStatus; value: string | null }> {
  const locked = settings.lockedValue(definition.key);
  const stored = locked ?? (await readSetting(session, definition.key));
  const base = {
    key: definition.key,
    required: definition.secret.required,
    locked: locked !== undefined,
  };
  if (isSecretRef(stored)) {
    const value = sources.env[stored.$env] ?? "";
    return {
      status: { ...base, source: "env", env: stored.$env, available: value !== "", error: null },
      value: value === "" ? null : value,
    };
  }
  if (isEncryptedValue(stored)) {
    try {
      const value = decryptSecret(encryptionKeyOf(sources.encryption), definition.key, stored);
      return {
        status: { ...base, source: "encrypted", env: null, available: true, error: null },
        value,
      };
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      return {
        status: {
          ...base,
          source: "encrypted",
          env: null,
          available: false,
          error: error.message,
        },
        value: null,
      };
    }
  }
  return {
    status: { ...base, source: null, env: null, available: false, error: null },
    value: null,
  };
}

function secretDefinition(
  settings: SettingsRegistry,
  key: string,
): SettingDefinition & { secret: SecretOptions } {
  const definition = settings.get(key);
  if (definition?.secret === undefined) throw new Error(`"${key}" is not a secret setting`);
  return definition as SettingDefinition & { secret: SecretOptions };
}

/** Every secret setting and where it stands. */
export async function secretStatuses(
  session: Session,
  settings: SettingsRegistry,
  sources: SecretSources,
): Promise<SecretStatus[]> {
  const statuses: SecretStatus[] = [];
  for (const definition of settings.list()) {
    if (definition.secret === undefined) continue;
    const resolved = await resolveSecret(
      session,
      settings,
      secretDefinition(settings, definition.key),
      sources,
    );
    statuses.push(resolved.status);
  }
  return statuses;
}

/** The value of a secret setting, read when it is used. */
export async function readSecret(
  session: Session,
  settings: SettingsRegistry,
  key: string,
  sources: SecretSources,
): Promise<string> {
  const { status, value } = await resolveSecret(
    session,
    settings,
    secretDefinition(settings, key),
    sources,
  );
  if (value === null) {
    throw new SecretUnavailableError(key, status.env, status.error ?? undefined);
  }
  return value;
}

/** A setting as the admin sees it. */
export interface SettingView {
  key: string;
  /** Set in `cms.config.ts`: read-only. */
  locked: boolean;
  /** The value in use (locked, stored or default); `null` when unset. Always `null` for a secret. */
  value: unknown;
  /** Where a secret stands; `null` for a plain setting. */
  secret: SecretStatus | null;
}

/**
 * What changing a setting does besides storing it, such as moving the URLs of
 * posts when the permalink changes (ADR 0025). Applied before the value is
 * stored, by the admin and by an import.
 */
export interface SettingEffect {
  /** The dry run of a new value: `null` when it changes nothing. */
  preview(value: unknown): Promise<SettingEffectPreview | null>;
  /**
   * Applies a new value. Without `confirm`, a destructive change throws
   * `MigrationError` with its dry run. `lockHeld` is set by an import, which
   * holds the schema lock.
   */
  apply(
    value: unknown,
    options: { confirm: boolean; lockHeld: boolean; actor?: Actor | undefined },
  ): Promise<void>;
  /**
   * After the new value is stored, outside its transaction: what follows the
   * change, knowing who made it. It never throws and is idempotent: what goes
   * wrong is worked around and returned as notices, and the stored value
   * stays (ADR 0025).
   */
  committed?(value: unknown, options: { actor: Actor }): Promise<readonly string[]>;
}

export interface SettingEffectPreview {
  /** Needs confirmation, like a destructive migration. */
  destructive: boolean;
  /** The dry run, for the plan. */
  details: unknown;
}

export interface SettingsServiceOptions extends SecretSources {
  database: Database;
  settings: SettingsRegistry;
  capabilities?: CapabilityRegistry | undefined;
  /** Effects of settings, by key. */
  effects?: Readonly<Record<string, SettingEffect>> | undefined;
  /**
   * The effect of a key `effects` does not name, found when it changes: the
   * settings a plugin's URL pattern follows (ADR 0047).
   */
  effectOf?: ((key: string) => SettingEffect | undefined) | undefined;
  /**
   * Told after the values are committed and their effects' `committed` step
   * ran (a new theme is active by then), with the keys stored (ADR 0028).
   */
  changes?: ChangeEvents | undefined;
  /**
   * Whether entries of a collection may be the front page or the posts page
   * (the `frontPage` role, ADR 0046): the schema registry's `canBeFrontPage`.
   * Without it, Reading accepts no entry.
   */
  canBeFrontPage?: ((collection: string) => boolean) | undefined;
}

export interface SettingsUpdateOptions extends AccessOptions {
  /** Confirms a destructive effect, such as published posts that move. */
  confirm?: boolean | undefined;
}

/** The settings after a change, and what the effects that followed it had to work around. */
export interface SettingsUpdateResult {
  settings: SettingView[];
  /** From the effects' `committed` step: the change is stored all the same (ADR 0025). */
  notices: string[];
}

/**
 * Runs an effect's `committed` step, after the value is stored and outside
 * its transaction. The stored value is never reverted: an effect that throws
 * anyway becomes a notice, so the change still answers with success.
 */
export async function runCommitted(
  key: string,
  effect: SettingEffect,
  value: unknown,
  actor: Actor,
): Promise<string[]> {
  if (effect.committed === undefined) return [];
  try {
    return [...(await effect.committed(value, { actor }))];
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [`${key} is stored, but what follows the change failed: ${reason}`];
  }
}

/** Reading and changing the site's settings (ADR 0010, ADR 0025). */
export interface SettingsService {
  readonly registry: SettingsRegistry;
  /** Every setting with its value, or its status for a secret. Needs `settings:manage`. */
  list(access: AccessOptions): Promise<SettingView[]>;
  /**
   * Changes some settings at once; needs `settings:manage`, or each key's own
   * `capability` (all of them, or nothing changes). A plain setting
   * takes its value. A secret takes its value as text (stored encrypted), a
   * `{ "$env": "NAME" }` reference, or `null` to remove it. Locked and unknown
   * settings are refused, under their key.
   */
  update(
    changes: Readonly<Record<string, unknown>>,
    access: SettingsUpdateOptions,
  ): Promise<SettingsUpdateResult>;
  /** The value in use of a plain setting: locked, stored (when valid) or default. */
  value(key: string): Promise<unknown>;
  /**
   * Whether a value is stored for a plain setting but no longer passes its
   * definition, so its default is used: a theme's setting whose declaration
   * changed in a new version (ADR 0058). Never for a locked setting.
   */
  ignored(key: string): Promise<boolean>;
  /** The value of a secret setting, when it is used. */
  secret(key: string): Promise<string>;
  secrets(): Promise<SecretStatus[]>;
  /**
   * Stores the values `cms.config.ts` sets, so every reader of `cms_settings`
   * sees them; secrets are not stored (ADR 0025). Called at boot.
   */
  storeLocked(): Promise<void>;
}

/** The message for a secret entered in the admin when there is no key. */
export const NO_ENCRYPTION_KEY_MESSAGE =
  "There is no encryption key to store this secret: set CMS_ENCRYPTION_KEY, or create the key file with `cli key generate`";

export function createSettingsService(options: SettingsServiceOptions): SettingsService {
  const { database, settings } = options;
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const canBeFrontPage = options.canBeFrontPage ?? (() => false);
  const session = sessionOf(database);
  const sources: SecretSources = { env: options.env, encryption: options.encryption };

  async function value(key: string): Promise<unknown> {
    const definition = settings.get(key);
    if (definition === undefined) throw new Error(`Unknown setting "${key}"`);
    if (definition.secret !== undefined) throw new Error(`"${key}" is a secret setting`);
    if (settings.isLocked(key)) return settings.lockedValue(key);
    const stored = await readSetting(session, key);
    const parsed =
      stored === undefined ? undefined : (definition.read ?? definition.schema).safeParse(stored);
    return parsed?.success === true ? parsed.data : (definition.default ?? null);
  }

  async function ignored(key: string): Promise<boolean> {
    const definition = settings.get(key);
    if (definition === undefined || definition.secret !== undefined || settings.isLocked(key)) {
      return false;
    }
    const stored = await readSetting(session, key);
    return (
      stored !== undefined && !(definition.read ?? definition.schema).safeParse(stored).success
    );
  }

  async function list(): Promise<SettingView[]> {
    const views: SettingView[] = [];
    for (const definition of settings.list()) {
      const locked = settings.isLocked(definition.key);
      if (definition.secret === undefined) {
        views.push({
          key: definition.key,
          locked,
          value: await value(definition.key),
          secret: null,
        });
        continue;
      }
      const { status } = await resolveSecret(
        session,
        settings,
        secretDefinition(settings, definition.key),
        sources,
      );
      views.push({ key: definition.key, locked, value: null, secret: status });
    }
    return views;
  }

  /**
   * The rules between the Reading settings, on the values they will have
   * (ADR 0027), and that a chosen entry is of a collection with `frontPage`
   * (ADR 0046), outside the trash. One unpublished or trashed later is not
   * refused: `/` falls back to the site's index.
   */
  async function checkReading(planned: ReadonlyMap<string, unknown>): Promise<void> {
    const keys = ["reading.frontPage", "reading.postsPage"] as const;
    if (!keys.some((key) => planned.has(key))) return;
    if (keys.some((key) => settings.get(key) === undefined)) return;
    const next = async (key: string) => (planned.has(key) ? planned.get(key) : await value(key));
    const reading = {
      "reading.frontPage": String(await next("reading.frontPage")),
      "reading.postsPage": ((await next("reading.postsPage")) ?? null) as string | null,
    };
    const issues: ValidationIssue[] = readingIssues(reading).map(({ key, message }) => ({
      path: [key],
      message,
    }));
    for (const key of keys) {
      const id = reading[key];
      if (!planned.has(key) || id === null || id === FRONT_PAGE_INDEX) continue;
      const record = await entryRecord(session, id);
      if (record === null || !canBeFrontPage(record.collection) || record.deletedAt !== null) {
        issues.push({ path: [key], message: notFrontPageMessage(id) });
      }
    }
    if (issues.length > 0) throw new ValidationError(issues);
  }

  /** What to store for a change: a value, or `null` to delete the setting. */
  function planChange(key: string, input: unknown): unknown {
    const definition = settings.get(key);
    if (definition === undefined) throw ValidationError.at([key], `Unknown setting "${key}"`);
    if (settings.isLocked(key)) {
      throw ValidationError.at(
        [key],
        `"${key}" is set in cms.config.ts; change it there, or remove it there to edit it here`,
        "setting_locked",
      );
    }
    if (definition.secret === undefined) return settings.parse(key, input);
    if (input === null || isSecretRef(input)) return input;
    if (typeof input !== "string" || input === "") {
      throw ValidationError.at(
        [key],
        `Give the secret "${key}" as text, as { "$env": "NAME" }, or null to remove it`,
      );
    }
    const encryption = encryptionKeyOf(options.encryption);
    if (encryption === null) {
      throw ValidationError.at([key], NO_ENCRYPTION_KEY_MESSAGE, "no_encryption_key");
    }
    return encryptSecret(encryption, key, input);
  }

  return {
    registry: settings,

    async list(access) {
      capabilities.require(access.actor, "settings:manage", "manage settings");
      return list();
    },

    async update(changes, access) {
      const { actor } = access;
      // `settings:manage` changes any setting; another capability only those that name it.
      const keys = Object.keys(changes);
      if (
        !capabilities.can(actor, "settings:manage") &&
        (keys.length === 0 ||
          keys.some((key) => {
            const own = settings.get(key)?.capability;
            return own === undefined || !capabilities.can(actor, own);
          }))
      ) {
        capabilities.require(actor, "settings:manage", "manage settings");
      }
      const planned = new Map<string, unknown>();
      const issues: ValidationIssue[] = [];
      for (const key of Object.keys(changes).sort()) {
        try {
          planned.set(key, planChange(key, changes[key]));
        } catch (error) {
          if (!(error instanceof ValidationError)) throw error;
          issues.push(...error.issues);
        }
      }
      if (issues.length > 0) throw new ValidationError(issues);
      await checkReading(planned);
      const effects: [SettingEffect, unknown, string][] = [];
      for (const [key, stored] of planned) {
        const effect = options.effects?.[key] ?? options.effectOf?.(key);
        if (effect === undefined || stored === null) continue;
        if (JSON.stringify(stored) === JSON.stringify(await readSetting(session, key))) continue;
        effects.push([effect, stored, key]);
      }
      // Every dry run first, so one confirmation shows all that changes.
      if (access.confirm !== true) {
        const destructive: Record<string, unknown> = {};
        for (const [effect, stored] of effects) {
          const preview = await effect.preview(stored);
          if (preview?.destructive === true) Object.assign(destructive, preview.details);
        }
        if (Object.keys(destructive).length > 0) {
          throw new MigrationError(
            "These settings change published content and need confirmation",
            "migration_needs_confirmation",
            { status: "needsConfirmation", ...destructive },
          );
        }
      }
      for (const [effect, stored] of effects) {
        await effect.apply(stored, {
          confirm: access.confirm === true,
          lockHeld: false,
          actor: access.actor,
        });
      }
      await transaction(database, async (tx) => {
        for (const [key, stored] of planned) {
          if (stored === null) await deleteSetting(tx, key);
          else await writeSetting(tx, key, stored);
        }
      });
      const notices: string[] = [];
      for (const [effect, stored, key] of effects) {
        notices.push(...(await runCommitted(key, effect, stored, access.actor)));
      }
      options.changes?.emit("settings:changed", { keys: [...planned.keys()] });
      return { settings: await list(), notices };
    },

    value,
    ignored,

    secret: (key) => readSecret(session, settings, key, sources),

    secrets: () => secretStatuses(session, settings, sources),

    async storeLocked() {
      for (const definition of settings.list()) {
        if (definition.secret !== undefined || !settings.isLocked(definition.key)) continue;
        const locked = settings.lockedValue(definition.key);
        const stored = await readSetting(session, definition.key);
        if (JSON.stringify(stored) !== JSON.stringify(locked)) {
          await writeSetting(session, definition.key, locked);
        }
      }
    },
  };
}
