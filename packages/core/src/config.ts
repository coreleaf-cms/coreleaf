import { createHash } from "node:crypto";
import {
  type Database,
  listSettings,
  readSetting,
  type SnapshotReference,
  sessionOf,
  transaction,
  writeSetting,
} from "@coreleaf/db";
import {
  CONFIG_FOLDERS,
  CONFIG_FORMAT_VERSION,
  type Collection,
  CollectionFileSchema,
  formatConfigFile,
  isSecretRef,
  SETTINGS_FILE,
  SettingsFileSchema,
  type Singleton,
  SingletonFileSchema,
  type Taxonomy,
  TaxonomyFileSchema,
  ThemeTokenOverridesSchema,
  themeOfTokensSettingKey,
} from "@coreleaf/schema";
import { z } from "zod";
import { type AccessOptions, type CapabilityRegistry, createCapabilityRegistry } from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import { isEncryptedValue } from "./encryption.ts";
import { ConfigInvalidError, ValidationError, type ValidationIssue } from "./errors.ts";
import { type ImportItem, type ImportResult, planHashOf, type SchemaRegistry } from "./registry.ts";
import {
  type EncryptionKeySource,
  type Environment,
  runCommitted,
  type SecretStatus,
  type SettingEffect,
  type SettingEffectPreview,
  type SettingsRegistry,
  secretStatuses,
} from "./settings.ts";
import { readSiteNotices, type SiteNotice } from "./site-notices.ts";
import { zodIssues } from "./values.ts";

/** Where the last export or import is recorded; internal, never exported. */
export const CONFIG_SYNC_SETTING = "internal.configSync";

const ConfigSyncSchema = z.strictObject({
  action: z.enum(["export", "import"]),
  hash: z.string(),
  at: z.string(),
});
export type ConfigSync = z.infer<typeof ConfigSyncSchema>;

/** The config files, by path relative to the config folder, in path order. */
export type ConfigFiles = ReadonlyMap<string, string>;

export interface ConfigSnapshot {
  files: ConfigFiles;
  /** SHA-256 of the paths and bytes of every file (ADR 0010). */
  hash: string;
  /** Things the reader should know, such as secrets written with a suggested variable. */
  notices: string[];
}

export interface ConfigStatus {
  /** The last export or import, or `null` when there was none. */
  lastSync: ConfigSync | null;
  currentHash: string;
  /** The config in the database differs from the last export or import. */
  drift: boolean;
  /** Secret settings; one with an `error` cannot be read and needs attention (ADR 0025). */
  secrets: SecretStatus[];
  /** What the CMS works around instead of refusing to start (a term without a page…). */
  notices: SiteNotice[];
}

export interface ConfigImportOptions extends AccessOptions {
  /** Confirms the destructive steps shown by the plan. */
  confirm?: boolean | undefined;
  /** Removes runtime definitions without a file, with their content. */
  prune?: boolean | undefined;
  /** Only plan: nothing changes. */
  dryRun?: boolean | undefined;
  /**
   * The `planHash` of the plan being applied (D3 of phase 2 task 10): when
   * the plan is no longer that one, nothing changes and the answer is
   * `planChanged` with the new plan.
   */
  expectedPlanHash?: string | undefined;
}

/** A setting whose stored value the import changes. */
export interface SettingChange {
  key: string;
  from: unknown;
  to: unknown;
  /** What changing it does besides storing it (the posts permalink moves URLs). */
  effect?: SettingEffectPreview | undefined;
}

export interface ConfigImportResult {
  /**
   * `applied`: something changed. `unchanged`: the database already matched.
   * `planned`: a dry run. `needsConfirmation`, `notApplicable` and
   * `planChanged` (not the plan of `expectedPlanHash`): nothing changed; see
   * the items.
   */
  status:
    | "applied"
    | "unchanged"
    | "planned"
    | "needsConfirmation"
    | "notApplicable"
    | "planChanged";
  /** The hash of the plan: definitions, settings and `prune`, to send as `expectedPlanHash`. */
  planHash: string;
  items: ImportItem[];
  settings: SettingChange[];
  notices: string[];
  /** The copy of the database taken before definitions were changed. */
  snapshot: SnapshotReference | null;
}

export interface ConfigServiceOptions {
  database: Database;
  registry: SchemaRegistry;
  settings: SettingsRegistry;
  capabilities?: CapabilityRegistry | undefined;
  /** Where secret references are resolved. Default: `process.env`. */
  env?: Environment | undefined;
  /** The key of the secrets entered in the admin (ADR 0025). */
  encryption?: EncryptionKeySource | undefined;
  /** Effects of settings, applied when an import changes them. */
  effects?: Readonly<Record<string, SettingEffect>> | undefined;
  /**
   * Settings whose key changed, old to new: an export made before the change
   * imports under the new key, with a notice (ADR 0047).
   */
  renamedSettings?: Readonly<Record<string, string>> | undefined;
  /** The effect of a key `effects` does not name (ADR 0047), as in the settings service. */
  effectOf?: ((key: string) => SettingEffect | undefined) | undefined;
  /** Told after an import stored settings, with their keys (ADR 0028). */
  changes?: ChangeEvents | undefined;
  now?: (() => Date) | undefined;
}

export interface ConfigService {
  /** The config as files, without writing anything. */
  snapshot(options: AccessOptions): Promise<ConfigSnapshot>;
  /**
   * Builds the files, hands them to `write` (which must replace the folder
   * atomically) and records the export once `write` succeeds.
   */
  export(
    write: (files: ConfigFiles) => Promise<void>,
    options: AccessOptions,
  ): Promise<ConfigSnapshot>;
  status(options: AccessOptions): Promise<ConfigStatus>;
  /**
   * Validates every file, plans every change, then applies the definitions
   * and the settings (ADR 0010). A single invalid file stops the import
   * before anything changes.
   */
  import(files: ConfigFiles, options: ConfigImportOptions): Promise<ConfigImportResult>;
}

interface ParsedConfig {
  collections: Collection[];
  singletons: Singleton[];
  taxonomies: Taxonomy[];
  settings: Map<string, unknown>;
  /** The files as the CMS writes them, for the hash of the import. */
  normalized: Map<string, string>;
  notices: string[];
}

const ITEM_FILE = /^(collections|singletons|taxonomies)\/([^/]+)\.json$/;

/** The hash of a set of files: their sorted paths and bytes. */
export function configHash(files: ConfigFiles): string {
  const hash = createHash("sha256");
  for (const path of [...files.keys()].sort()) {
    hash
      .update(path)
      .update("\n")
      .update(files.get(path) ?? "")
      .update("\0");
  }
  return hash.digest("hex");
}

export function createConfigService(options: ConfigServiceOptions): ConfigService {
  const { database, registry, settings } = options;
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const session = sessionOf(database);
  const requireManage = (options: AccessOptions) =>
    capabilities.require(options.actor, "config:manage", "export and import the config");

  async function build(): Promise<ConfigSnapshot> {
    const entries: [string, string][] = [];
    const notices: string[] = [];
    const file = (folder: string, slug: string) => `${folder}/${slug}.json`;
    const runtime = <T extends { source: string }>(items: T[], slug: (item: T) => string) =>
      items
        .filter((item) => item.source === "runtime")
        .sort((a, b) => (slug(a) < slug(b) ? -1 : 1));

    for (const item of runtime(registry.taxonomies.list(), (t) => t.taxonomy.slug)) {
      const content = TaxonomyFileSchema.parse({
        formatVersion: CONFIG_FORMAT_VERSION,
        taxonomy: item.taxonomy,
      });
      entries.push([file(CONFIG_FOLDERS.taxonomy, item.taxonomy.slug), formatConfigFile(content)]);
    }
    for (const item of runtime(registry.singletons.list(), (s) => s.singleton.slug)) {
      const content = SingletonFileSchema.parse({
        formatVersion: CONFIG_FORMAT_VERSION,
        singleton: item.singleton,
      });
      entries.push([
        file(CONFIG_FOLDERS.singleton, item.singleton.slug),
        formatConfigFile(content),
      ]);
    }
    for (const item of runtime(registry.collections.list(), (c) => c.collection.slug)) {
      const content = CollectionFileSchema.parse({
        formatVersion: CONFIG_FORMAT_VERSION,
        collection: item.collection,
      });
      entries.push([
        file(CONFIG_FOLDERS.collection, item.collection.slug),
        formatConfigFile(content),
      ]);
    }

    // Settings: sorted by key; defaults written explicitly; secrets as references.
    const values: Record<string, unknown> = {};
    for (const definition of settings.list()) {
      if (settings.isLocked(definition.key)) continue;
      const stored = await readSetting(session, definition.key);
      if (definition.secret !== undefined) {
        if (isSecretRef(stored)) {
          values[definition.key] = { $env: stored.$env };
        } else if (isEncryptedValue(stored)) {
          // A value entered in the admin never leaves the database (ADR 0025).
          values[definition.key] = { $env: definition.secret.env };
          notices.push(
            `The secret setting "${definition.key}" is stored encrypted and is exported as $env ${definition.secret.env}; where these files are imported, set that variable or enter the secret in the admin`,
          );
        } else {
          values[definition.key] = { $env: definition.secret.env };
          notices.push(
            `The secret setting "${definition.key}" has no variable yet; it is exported as $env ${definition.secret.env}`,
          );
        }
        continue;
      }
      const parsed =
        stored === undefined ? undefined : (definition.read ?? definition.schema).safeParse(stored);
      if (parsed?.success === true) {
        values[definition.key] = parsed.data;
      } else if (
        definition.default !== undefined &&
        (definition.exportDefault !== false || parsed !== undefined)
      ) {
        if (parsed !== undefined) {
          notices.push(
            `The stored value of "${definition.key}" is invalid; its default is exported`,
          );
        }
        values[definition.key] = definition.default;
      }
    }
    // Tokens stored for a theme this site does not have travel with the rest (ADR 0030).
    for (const { key, value } of await listSettings(session)) {
      if (settings.get(key) !== undefined || themeOfTokensSettingKey(key) === null) continue;
      const overrides = ThemeTokenOverridesSchema.safeParse(value);
      if (overrides.success) values[key] = overrides.data;
    }
    const sorted = Object.fromEntries(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)));
    entries.push([
      SETTINGS_FILE,
      formatConfigFile({ formatVersion: CONFIG_FORMAT_VERSION, settings: sorted }),
    ]);

    entries.sort(([a], [b]) => (a < b ? -1 : 1));
    const files = new Map(entries);
    return { files, hash: configHash(files), notices };
  }

  async function lastSync(): Promise<ConfigSync | null> {
    const parsed = ConfigSyncSchema.safeParse(await readSetting(session, CONFIG_SYNC_SETTING));
    return parsed.success ? parsed.data : null;
  }

  /**
   * The problems the registry finds in the definitions (a reference to a
   * collection that does not exist), on the files they came from. Its issues
   * start with `[kind, slug]` or `[plural, index]`.
   */
  function invalidFiles(error: ValidationError, parsed: ParsedConfig): ConfigInvalidError {
    const definitions = {
      collection: parsed.collections,
      singleton: parsed.singletons,
      taxonomy: parsed.taxonomies,
    };
    const problems = new Map<string, ValidationIssue[]>();
    for (const issue of error.issues) {
      const [where, which, ...rest] = issue.path;
      const kind = (Object.keys(CONFIG_FOLDERS) as (keyof typeof CONFIG_FOLDERS)[]).find(
        (k) => k === where || CONFIG_FOLDERS[k] === where,
      );
      const slug =
        kind !== undefined && typeof which === "number"
          ? definitions[kind][which]?.slug
          : typeof which === "string"
            ? which
            : undefined;
      const located = kind !== undefined && slug !== undefined;
      const name = located ? `${CONFIG_FOLDERS[kind]}/${slug}.json` : "(definitions)";
      const path = located ? [kind, ...rest] : issue.path;
      problems.set(name, [...(problems.get(name) ?? []), { path, message: issue.message }]);
    }
    return new ConfigInvalidError([...problems].map(([name, issues]) => ({ file: name, issues })));
  }

  /** Reads and validates every file; collects all problems before failing. */
  function parseFiles(files: ConfigFiles): ParsedConfig {
    const parsed: ParsedConfig = {
      collections: [],
      singletons: [],
      taxonomies: [],
      settings: new Map(),
      normalized: new Map(),
      notices: [],
    };
    const problems = new Map<string, ValidationIssue[]>();
    const fail = (file: string, ...issues: ValidationIssue[]) => {
      problems.set(file, [...(problems.get(file) ?? []), ...issues]);
    };
    for (const [path, text] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const item = ITEM_FILE.exec(path);
      if (path !== SETTINGS_FILE && item === null) {
        fail(path, { path: [], message: "Unknown config file" });
        continue;
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch (error) {
        fail(path, { path: [], message: `Invalid JSON: ${(error as Error).message}` });
        continue;
      }
      if (path === SETTINGS_FILE) {
        const file = SettingsFileSchema.safeParse(json);
        if (!file.success) {
          fail(path, ...zodIssues(file.error, json, []));
          continue;
        }
        const values: Record<string, unknown> = {};
        const read = { ...file.data.settings };
        for (const [old, current] of Object.entries(options.renamedSettings ?? {})) {
          if (!(old in read)) continue;
          if (!(current in read)) {
            read[current] = read[old];
            parsed.notices.push(`"${old}" is now "${current}": its value is imported there`);
          }
          delete read[old];
        }
        for (const key of Object.keys(read).sort()) {
          const value = read[key];
          if (settings.isLocked(key)) {
            parsed.notices.push(
              `"${key}" is set in cms.config.ts; its value in ${path} is ignored`,
            );
            continue;
          }
          // The tokens of a theme this site does not have: stored, and used if it appears (ADR 0030).
          const theme = themeOfTokensSettingKey(key);
          const definition = settings.get(key);
          if (theme !== null && definition === undefined) {
            const overrides = ThemeTokenOverridesSchema.safeParse(value);
            if (!overrides.success) {
              fail(path, ...zodIssues(overrides.error, value, [key]));
              continue;
            }
            parsed.settings.set(key, overrides.data);
            values[key] = overrides.data;
            parsed.notices.push(
              `The theme ${theme} is not available here: its tokens ("${key}") are stored, and used when it is`,
            );
            continue;
          }
          // A setting read more leniently than it is written: what its definition
          // no longer accepts is stored anyway, and ignored where it is used.
          if (definition?.read !== undefined) {
            const lenient = definition.read.safeParse(value);
            if (!lenient.success) {
              fail(path, ...zodIssues(lenient.error, value, [key]));
              continue;
            }
            const strict = definition.schema.safeParse(value);
            if (!strict.success) {
              const parts = strict.error.issues.flatMap((issue) => {
                const at = issue.path.map(String);
                return issue.code === "unrecognized_keys"
                  ? issue.keys.map((name) => [...at, name].join("."))
                  : [at.join(".")];
              });
              parsed.notices.push(
                `"${key}" has values that are not accepted here; they are stored and ignored: ${parts.join(", ")}`,
              );
            }
            parsed.settings.set(key, lenient.data);
            values[key] = lenient.data;
            continue;
          }
          try {
            const checked = settings.parse(key, value);
            parsed.settings.set(key, checked);
            values[key] = checked;
          } catch (error) {
            if (!(error instanceof ValidationError)) throw error;
            fail(path, ...error.issues);
          }
        }
        parsed.normalized.set(
          path,
          formatConfigFile({ formatVersion: CONFIG_FORMAT_VERSION, settings: values }),
        );
        continue;
      }
      const [, folder, slug] = item as RegExpExecArray;
      const schema =
        folder === CONFIG_FOLDERS.collection
          ? CollectionFileSchema
          : folder === CONFIG_FOLDERS.singleton
            ? SingletonFileSchema
            : TaxonomyFileSchema;
      const file = schema.safeParse(json);
      if (!file.success) {
        fail(path, ...zodIssues(file.error, json, []));
        continue;
      }
      const data = file.data as {
        collection?: Collection;
        singleton?: Singleton;
        taxonomy?: Taxonomy;
      };
      const definition = (data.collection ?? data.singleton ?? data.taxonomy) as { slug: string };
      if (definition.slug !== slug) {
        fail(path, {
          path: [],
          message: `The file name must be the slug: "${definition.slug}.json"`,
        });
        continue;
      }
      if (folder === CONFIG_FOLDERS.collection) parsed.collections.push(definition as Collection);
      else if (folder === CONFIG_FOLDERS.singleton) parsed.singletons.push(definition as Singleton);
      else parsed.taxonomies.push(definition as Taxonomy);
      parsed.normalized.set(path, formatConfigFile(file.data));
    }
    if (problems.size > 0) {
      throw new ConfigInvalidError([...problems].map(([file, issues]) => ({ file, issues })));
    }
    return parsed;
  }

  return {
    async import(files, access) {
      requireManage(access);
      const parsed = parseFiles(files);
      const notices = [...parsed.notices];
      // The dry runs of setting effects come first: a destructive one that is
      // not confirmed turns the whole import into a plan.
      const effects = new Map<string, SettingEffectPreview>();
      for (const [key, value] of parsed.settings) {
        const preview = await (options.effects?.[key] ?? options.effectOf?.(key))?.preview(value);
        if (preview !== undefined && preview !== null) effects.set(key, preview);
      }
      const unconfirmed =
        access.confirm !== true && [...effects.values()].some((effect) => effect.destructive);
      // Settings are compared, the plan hashed and the settings written under
      // the schema lock, so two imports never interleave.
      let changes: SettingChange[] = [];
      let planHash = "";
      let stale = false;
      let outcome: ConfigImportResult | undefined;
      await registry
        .importDefinitions(
          {
            collections: parsed.collections,
            singletons: parsed.singletons,
            taxonomies: parsed.taxonomies,
          },
          {
            actor: access.actor,
            confirm: access.confirm,
            prune: access.prune,
            dryRun: access.dryRun === true || unconfirmed,
            decide: async (items) => {
              changes = await settingChanges();
              planHash = planHashOf({ items, settings: changes, prune: access.prune === true });
              stale = access.expectedPlanHash !== undefined && access.expectedPlanHash !== planHash;
              return !stale;
            },
            whileLocked: async (result) => {
              outcome = await settle(result);
            },
          },
        )
        .catch((error: unknown) => {
          if (error instanceof ValidationError) throw invalidFiles(error, parsed);
          throw error;
        });
      if (outcome === undefined) throw new Error("The import finished without a result");
      return outcome;

      async function settingChanges(): Promise<SettingChange[]> {
        const found: SettingChange[] = [];
        for (const [key, value] of parsed.settings) {
          const stored = await readSetting(session, key);
          const definition = settings.get(key);
          const missing =
            definition?.secret !== undefined &&
            isSecretRef(value) &&
            (env[value.$env] ?? "") === "";
          // The export writes an encrypted secret as a reference; importing
          // it back where the variable is not set keeps the stored value.
          if (missing && isEncryptedValue(stored)) {
            notices.push(
              `The secret setting "${key}" keeps its encrypted value: ${(value as { $env: string }).$env} is not set here`,
            );
            continue;
          }
          if (JSON.stringify(stored) !== JSON.stringify(value)) {
            const effect = effects.get(key);
            found.push({
              key,
              from: redact(stored ?? null),
              to: value,
              ...(effect !== undefined && { effect }),
            });
          }
          if (missing) {
            notices.push(
              `The secret setting "${key}" needs the environment variable ${(value as { $env: string }).$env}, which is not set here`,
            );
          }
        }
        return found;
      }

      async function settle(result: ImportResult): Promise<ConfigImportResult> {
        const answer = (status: ConfigImportResult["status"]) => ({
          status,
          planHash,
          items: result.items,
          settings: changes,
          notices,
          snapshot: result.status === "applied" ? result.snapshot : null,
        });
        if (stale) return answer("planChanged");
        const blocked = result.status === "needsConfirmation" || result.status === "notApplicable";
        if (blocked || unconfirmed || result.status === "planned" || access.dryRun === true) {
          return answer(
            blocked
              ? result.status
              : unconfirmed
                ? "needsConfirmation"
                : result.status === "unchanged" && changes.length === 0
                  ? "unchanged"
                  : "planned",
          );
        }
        for (const change of changes) {
          if (change.effect === undefined) continue;
          await (options.effects?.[change.key] ?? options.effectOf?.(change.key))?.apply(
            change.to,
            {
              confirm: true,
              lockHeld: true,
              actor: access.actor,
            },
          );
        }
        if (changes.length > 0) {
          await transaction(database, async (tx) => {
            for (const change of changes) await writeSetting(tx, change.key, change.to);
          });
        }
        for (const change of changes) {
          const effect = options.effects?.[change.key] ?? options.effectOf?.(change.key);
          if (change.effect === undefined || effect === undefined) continue;
          notices.push(...(await runCommitted(change.key, effect, change.to, access.actor)));
        }
        const sync: ConfigSync = {
          action: "import",
          hash: configHash(parsed.normalized),
          at: now().toISOString(),
        };
        await writeSetting(session, CONFIG_SYNC_SETTING, sync);
        if (changes.length > 0) {
          options.changes?.emit("settings:changed", { keys: changes.map(({ key }) => key) });
        }
        return answer(result.status === "applied" || changes.length > 0 ? "applied" : "unchanged");
      }
    },

    async snapshot(access) {
      requireManage(access);
      return build();
    },

    async export(write, access) {
      requireManage(access);
      const snapshot = await build();
      await write(snapshot.files);
      const sync: ConfigSync = { action: "export", hash: snapshot.hash, at: now().toISOString() };
      await writeSetting(session, CONFIG_SYNC_SETTING, sync);
      return snapshot;
    },

    async status(access) {
      requireManage(access);
      const [current, last] = [await build(), await lastSync()];
      return {
        lastSync: last,
        currentHash: current.hash,
        drift: last === null || last.hash !== current.hash,
        secrets: await secretStatuses(session, settings, { env, encryption: options.encryption }),
        notices: await readSiteNotices(session),
      };
    },
  };
}

/** An encrypted value is shown as a marker in plans, never as its ciphertext. */
function redact(value: unknown): unknown {
  return isEncryptedValue(value) ? { $encrypted: true } : value;
}
