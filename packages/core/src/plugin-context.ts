import {
  type Database,
  type PluginTables as DeclaredTables,
  pluginTableRepository,
} from "@coreleaf/db";
import type {
  PluginContent,
  PluginContext,
  PluginHttp,
  PluginJobs,
  PluginLogger,
  PluginMail,
  PluginMedia,
  PluginPages,
  PluginRedirects,
  PluginRow,
  PluginSettings,
  PluginTables,
} from "@coreleaf/plugin-kit";
import {
  cspSource,
  type EntryListInput,
  EntryListInputSchema,
  type EntryResponse,
  MediaListInputSchema,
  type MediaResponse,
} from "@coreleaf/schema";
import type { Permission, PluginPermissions } from "@coreleaf/schema/manifests";
import { SYSTEM_ACTOR } from "./access.ts";
import type { EntriesService, Entry } from "./entries.ts";
import { CmsError, ConflictError } from "./errors.ts";
import type { Media, MediaService } from "./media.ts";
import { createPluginFetch, type PluginFetchOptions } from "./plugin-fetch.ts";
import { parse } from "./values.ts";

/**
 * A plugin reached a service its approved permissions do not grant (ADR 0034).
 * The message names the plugin and the permission, so the site's owner can
 * tell which declaration is missing.
 */
export class PluginPermissionError extends CmsError {
  readonly plugin: string;
  readonly permission: Permission;

  constructor(plugin: string, permission: Permission, detail?: string) {
    super(
      "plugin_permission",
      `The plugin "${plugin}" has no permission "${permission}"${detail === undefined ? "" : ` ${detail}`}`,
    );
    this.plugin = plugin;
    this.permission = permission;
  }
}

/**
 * How the core's records become what the REST API answers (author profiles,
 * routes, media URLs): the server gives them, as it does to templates.
 */
export interface PluginResponders {
  entry(entry: Entry): Promise<EntryResponse>;
  media(media: Media): Promise<MediaResponse>;
}

export interface PluginContextOptions {
  plugin: { name: string; version: string; segment: string };
  /** The permissions the admin approved; the context grants only these. */
  permissions: PluginPermissions;
  tables: DeclaredTables;
  database: Database;
  entries: EntriesService;
  media: MediaService;
  respond: PluginResponders;
  /** Its settings and secrets, from `createPluginSettings`. */
  settings: PluginSettings;
  /** Its jobs, from `createPluginJobs`. */
  jobs: PluginJobs;
  /** Its outgoing requests, from `createPluginFetch`; tests give their own. */
  http?: PluginHttp;
  /** Its mail, from `createMailService(...).forPlugin`; without it, sending is refused. */
  mail?: PluginMail;
  /** Its redirect rules, from `createRedirects`. */
  redirects?: PluginRedirects;
  /** The page cache, for the tags its blocks' loads declared. */
  pages?: PluginPages;
  /** The public path of a published entry, for `links` (`publicEntryPath`). */
  entryPath?: (id: string) => Promise<string | null>;
  logger: PluginLogger;
}

/**
 * The context a plugin's `activate` and `deactivate` receive (ADR 0034).
 * Each service checks the approved permissions when it is reached; the
 * operations run as the system, within the scope the permission names.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPluginContext(options: PluginContextOptions): PluginContext {
  const { plugin, permissions } = options;
  const options_ = { actor: SYSTEM_ACTOR };
  const deny = (permission: Permission, detail?: string): never => {
    throw new PluginPermissionError(plugin.name, permission, detail);
  };
  const require = (permission: Permission) => {
    if (permissions[permission] === undefined) deny(permission);
  };
  const collection = (permission: "content:read" | "content:write", slug: string) => {
    const scope = permissions[permission];
    if (scope === undefined) deny(permission);
    else if (!scope.collections.includes(slug)) deny(permission, `for the collection "${slug}"`);
  };
  const reading = (slug: string) => {
    // Writing a collection includes reading it.
    if (permissions["content:write"]?.collections.includes(slug) === true) return;
    collection("content:read", slug);
  };

  let repository: PluginTables | undefined;
  const tables = (): PluginTables => {
    require("tables");
    repository ??= pluginTableRepository(options.database, {
      name: plugin.name,
      segment: plugin.segment,
      tables: options.tables,
    });
    return repository;
  };

  const { respond } = options;
  const content: PluginContent = {
    async list(slug, query: EntryListInput = {}) {
      reading(slug);
      const result = await options.entries.list(slug, parse(EntryListInputSchema, query), options_);
      return {
        items: await Promise.all(result.items.map((entry) => respond.entry(entry))),
        total: result.total,
      };
    },
    async get(slug, id) {
      reading(slug);
      return respond.entry(await options.entries.get(slug, id, options_));
    },
    async create(slug, input) {
      collection("content:write", slug);
      return respond.entry(await options.entries.create(slug, input, options_));
    },
    async update(slug, id, input) {
      collection("content:write", slug);
      return respond.entry(await options.entries.update(slug, id, input, options_));
    },
    async trash(slug, id) {
      collection("content:write", slug);
      return respond.entry(await options.entries.trash(slug, id, options_));
    },
  };

  const mediaReading = () => {
    if (permissions["media:write"] === undefined) require("media:read");
  };
  const media: PluginMedia = {
    async list(query = {}) {
      mediaReading();
      const { q, ...filters } = parse(MediaListInputSchema, query);
      const result = await options.media.list({ ...filters, search: q }, options_);
      return {
        items: await Promise.all(result.items.map((item) => respond.media(item))),
        total: result.total,
      };
    },
    async get(id) {
      mediaReading();
      return respond.media(await options.media.get(id, options_));
    },
    async updateAlt(id, alt) {
      require("media:write");
      return respond.media(await options.media.updateAlt(id, alt, options_));
    },
    async delete(id) {
      require("media:write");
      await options.media.delete(id, options_);
    },
  };

  const proxyTables: PluginTables = {
    insert: async (table: string, row: PluginRow) => tables().insert(table, row),
    select: async (table, where, opts) => tables().select(table, where, opts),
    count: async (table, where) => tables().count(table, where),
    update: async (table, where, values) => tables().update(table, where, values),
    delete: async (table, where, opts) => tables().delete(table, where, opts),
  };

  const settings: PluginSettings = {
    get(name) {
      require("settings");
      return options.settings.get(name);
    },
    async set(values) {
      require("settings");
      await options.settings.set(values);
    },
    async secret(name) {
      require("settings");
      return options.settings.secret(name);
    },
    async secretStatus(name) {
      require("settings");
      return options.settings.secretStatus(name);
    },
    async setSecret(name, value) {
      require("settings");
      await options.settings.setSecret(name, value);
    },
  };

  const jobs: PluginJobs = {
    async enqueue(name, payload, enqueue) {
      require("jobs");
      return options.jobs.enqueue(name, payload, enqueue);
    },
  };

  const fetchWith =
    options.http ??
    ({
      fetch: createPluginFetch({
        plugin: plugin.name,
        hosts: fetchHosts(options.permissions["http:fetch"]?.hosts, options.settings),
      }),
    } satisfies PluginHttp);
  const http: PluginHttp = {
    async fetch(url, init) {
      require("http:fetch");
      return fetchWith.fetch(url, init);
    },
  };

  const mail: PluginMail = {
    async send(message, sendOptions) {
      require("mail:send");
      if (options.mail === undefined) {
        throw new ConflictError("No mail transport is configured: set mail in cms.config.ts");
      }
      return options.mail.send(message, sendOptions);
    },
  };

  const none = (): never => {
    throw new Error(`The site keeps no redirect rules for "${plugin.name}"`);
  };
  const ruleStore = options.redirects;
  const redirects: PluginRedirects = {
    async list() {
      require("redirects");
      return ruleStore === undefined ? [] : ruleStore.list();
    },
    async add(rule) {
      require("redirects");
      return ruleStore === undefined ? none() : ruleStore.add(rule);
    },
    async update(id, rule) {
      require("redirects");
      return ruleStore === undefined ? none() : ruleStore.update(id, rule);
    },
    async remove(id) {
      require("redirects");
      return ruleStore === undefined ? false : ruleStore.remove(id);
    },
  };

  return Object.freeze({
    plugin: Object.freeze({ name: plugin.name, version: plugin.version }),
    http: Object.freeze(http),
    mail: Object.freeze(mail),
    redirects: Object.freeze(redirects),
    pages: Object.freeze(options.pages ?? { invalidate: () => {} }),
    logger: options.logger,
    jobs: Object.freeze(jobs),
    settings: Object.freeze(settings),
    tables: proxyTables,
    links: {
      // An id that is not a UUID names no entry: answered without a query.
      entryPath: async (id: string) =>
        typeof id === "string" && UUID.test(id) ? ((await options.entryPath?.(id)) ?? null) : null,
    },
    content: Object.freeze(content),
    media: Object.freeze(media),
  });
}

/**
 * The hosts `http:fetch` reaches: those it lists, or the host of the setting
 * it names (ADR 0034), read for each request from the settings' snapshot,
 * only when the value is an `https:` address on a plain host.
 */
function fetchHosts(
  declared: readonly string[] | { readonly setting: string } | undefined,
  settings: PluginSettings,
): PluginFetchOptions["hosts"] {
  if (declared === undefined) return [];
  if (Array.isArray(declared)) return declared;
  const { setting } = declared as { readonly setting: string };
  return {
    setting,
    host() {
      const source = cspSource(settings.get(setting));
      return source.ok && source.origin !== null ? new URL(source.origin).hostname : null;
    },
  };
}
