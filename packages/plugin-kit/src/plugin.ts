import type { NodeRender, NodeRenderProps } from "@coreleaf/render";
import {
  BlockNameSchema,
  type CreateEntryInput,
  type EntryListInput,
  type EntryPreview,
  type EntryResponse,
  type EntrySeo,
  type HeadElement,
  type ListResult,
  type MailMessageInput,
  type MediaListInput,
  type MediaResponse,
  type RedirectRuleInput,
  type RedirectRuleResponse,
  type UpdateEntryInput,
} from "@coreleaf/schema";
import type { ComponentChild } from "preact";
import { z } from "zod";
import { DefinitionError } from "./define.ts";
import { type PluginAntispam, type PluginForm, PluginFormsSchema } from "./form.ts";
import { type PluginRoute, PluginRoutesSchema } from "./plugin-route.ts";
import { type PluginWebhook, PluginWebhooksSchema } from "./webhook.ts";

/** Messages a plugin writes to the server's log, under its name. */
export interface PluginLogger {
  info(message: string, details?: Record<string, unknown>): void;
  warn(message: string, details?: Record<string, unknown>): void;
  error(message: string, details?: Record<string, unknown>): void;
}

/** A value of a plugin's table column (ADR 0035): what JSON can hold. */
export type PluginValue =
  | string
  | number
  | boolean
  | null
  | PluginValue[]
  | { [key: string]: PluginValue };
export type PluginRow = Record<string, PluginValue>;

/** How a select is ordered and paged (ADR 0035). */
export interface PluginSelectOptions {
  /** At most 1000; 100 by default. */
  limit?: number;
  /**
   * Columns of the primary key or of an index that follow the filter's in
   * it; by default the primary key, ascending.
   */
  order?: { columns: readonly string[]; direction?: "asc" | "desc" };
  /**
   * The ordered columns' values of the last row read: the page after it.
   * The order must hold every primary key column.
   */
  after?: PluginRow;
}

/**
 * The plugin's own tables, by the names `plugin.json` declares (ADR 0035).
 * Filters are equalities on the leading columns of the primary key or of an
 * index; an order, a page and a range use the columns that follow in it.
 * Ids of the core (entries, media, users) are plain values: one may point
 * to something that no longer exists, and a plugin treats it so.
 */
export interface PluginTables {
  insert(table: string, row: PluginRow): Promise<void>;
  /** `where` may be empty when `order` starts a key. */
  select(table: string, where: PluginRow, options?: PluginSelectOptions): Promise<PluginRow[]>;
  /** The rows `where` matches; an empty `where` counts the table. */
  count(table: string, where: PluginRow): Promise<number>;
  update(table: string, where: PluginRow, values: PluginRow): Promise<number>;
  /**
   * `below` deletes only the rows whose one column, the next after the
   * filter's in a key, is lower than its value: a retention.
   */
  delete(table: string, where: PluginRow, options?: { below?: PluginRow }): Promise<number>;
}

/**
 * Entries of the collections the manifest lists (ADR 0034). Reading needs
 * `content:read`; `create`, `update` and `trash` need `content:write`.
 * Entries come as the REST API returns them (`EntryResponse`).
 */
export interface PluginContent {
  list(collection: string, query?: EntryListInput): Promise<ListResult<EntryResponse>>;
  get(collection: string, id: string): Promise<EntryResponse>;
  create(collection: string, input: CreateEntryInput): Promise<EntryResponse>;
  update(collection: string, id: string, input: UpdateEntryInput): Promise<EntryResponse>;
  trash(collection: string, id: string): Promise<EntryResponse>;
}

/**
 * The media library: `list` and `get` need `media:read`; `updateAlt` and
 * `delete` need `media:write`. Items come as the REST API returns them.
 */
export interface PluginMedia {
  list(query?: MediaListInput): Promise<ListResult<MediaResponse>>;
  get(id: string): Promise<MediaResponse>;
  updateAlt(id: string, alt: string | null): Promise<MediaResponse>;
  delete(id: string): Promise<void>;
}

/**
 * What the core gives a plugin (ADR 0034): only what its approved permissions
 * grant. Reaching a service the manifest does not declare throws a permission
 * error naming the permission. The plugin never receives the database or the
 * core's internals. Later steps of phase 4 add the other services.
 */
/**
 * Its own settings and secrets, as `plugin.json` declares them (ADR 0039).
 * Needs `settings`. Names are those of the manifest; another plugin's
 * settings and the core's are out of reach.
 */
export interface PluginSettings {
  /**
   * The value in use of a setting: set in `cms.config.ts`, stored, else its
   * default (`null` when it has none). Synchronous: read from a snapshot the
   * core refreshes when the setting changes.
   */
  get(name: string): unknown;
  /** Changes some settings, checked as in the admin; a locked one is refused. */
  set(values: Readonly<Record<string, unknown>>): Promise<void>;
  /** A secret's value, when it is used; throws when it has none. Never log it. */
  secret(name: string): Promise<string>;
  /**
   * Where a secret stands, never its value: `env` (a variable), `encrypted`
   * (entered or set, stored encrypted) or `null` (none); `available` when
   * the CMS can read it now.
   */
  secretStatus(name: string): Promise<{
    readonly source: "env" | "encrypted" | null;
    readonly available: boolean;
  }>;
  /**
   * Stores a secret the plugin makes, such as a signing key, encrypted as one
   * entered in the admin (ADR 0039). Refused when the secret is locked in
   * `cms.config.ts` or the site has no encryption key.
   */
  setSecret(name: string, value: string): Promise<void>;
}

/** An outgoing request (ADR 0040). */
export interface PluginFetchInit {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
  /** The whole request's deadline, redirects included: 10 s by default, at most 30 s. */
  readonly timeoutMs?: number;
  /** The most its answer's body may hold: 5 MB by default, at most 20 MB. */
  readonly maxBytes?: number;
  readonly signal?: AbortSignal;
}

/**
 * Outgoing requests (ADR 0040). Needs `http:fetch`, which lists the hosts it
 * reaches. Only `http:` and `https:`, only public addresses (checked after
 * resolving the host, and on every redirect), with a deadline and a size
 * limit. It does not retry: queue a job to try again later (ADR 0041).
 */
export interface PluginHttp {
  /** Throws on a refused host, address or URL, a timeout or a body over its limit. */
  fetch(url: string | URL, init?: PluginFetchInit): Promise<Response>;
}

/**
 * A plugin's redirect rules (`redirects`, ADR 0038), kept by the core and
 * applied after the site's routes and slug history while the plugin runs.
 * A rule is checked when saved: a field error names what is wrong.
 */
export interface PluginRedirects {
  /** Its rules by source; `shadowed` when a published page holds the source now. */
  list(): Promise<readonly RedirectRuleResponse[]>;
  add(rule: RedirectRuleInput): Promise<RedirectRuleResponse>;
  update(id: string, rule: RedirectRuleInput): Promise<RedirectRuleResponse>;
  /** Whether it had the rule. */
  remove(id: string): Promise<boolean>;
}

/**
 * What a block's `load` gets (ADR 0036): the plugin's context, the page, and
 * what the page cache must know about the data it read.
 */
export interface BlockLoadContext {
  /** The plugin's context, with its permissions: its tables, content, settings. */
  readonly context: PluginContext;
  readonly page: PluginHeadPage;
  /** The site's public data, as templates get it; no permission (ADR 0034). */
  readonly site: PluginSite;
  /**
   * Tags of what it read, such as `snippet:42`: the page is dropped from the
   * cache when the plugin calls `context.pages.invalidate("snippet:42")`.
   * Every page with a loaded block of the plugin carries `plugin:<name>` too.
   */
  tag(...tags: string[]): void;
  /** The page shows something for this visitor only: it is never stored. */
  private(): void;
  /**
   * The visitor's value of a dimension (ADR 0042), such as
   * `acme-members:level`; `null` when no running plugin declares it. The
   * page is then cached once per value. Ask the same whatever the answer.
   */
  visitor(dimension: string): string | null;
}

/** Who a visitor dimension is computed for: a signed-in user without `content:edit`, or an editor. */
export interface PluginVisitorUser {
  readonly id: string;
  readonly role: string;
}

/**
 * Computes a user's value of a dimension `plugin.json` declares (ADR 0042):
 * one of its values. Kept a minute per user, a second at most; a throw, a
 * timeout or an unknown value gives the anonymous value and the page is not
 * stored.
 */
export type PluginVisitorResolver = (
  user: PluginVisitorUser,
  context: PluginContext,
) => string | Promise<string>;

/** A block's render, given what its `load` returned as `data`. */
export type PluginBlockRender = (
  props: NodeRenderProps & {
    readonly data?: unknown;
    /**
     * With `load`: which showing of this block, with these attrs, on the page
     * this is, from 1. The same block can show twice (in the entry and in the
     * footer's singleton): a block that writes ids makes them unique with it
     * (ADR 0036, amended).
     */
    readonly appearance?: number;
  },
) => ComponentChild;

/** A block of the module (ADR 0036): its render, and optionally a load phase before it. */
export interface PluginBlock {
  /** Renders the node; with `load`, `data` is what it returned. */
  readonly render: PluginBlockRender;
  /**
   * Reads what the block shows from the plugin's data, before the page
   * renders, after the template's queries: async, a second at most. Runs once
   * per page for each set of attrs, wherever the block is: the page's entry,
   * a singleton or an entry the template or the layout shows. A block in the
   * layout's content shows on every page, so its load must be fast, and
   * `ctx.private()` there keeps every page out of the cache.
   */
  readonly load?: (
    attrs: Readonly<Record<string, unknown>>,
    ctx: BlockLoadContext,
  ) => Promise<unknown>;
  /**
   * What shows when `load` failed or timed out, or did not run for this node
   * (a block in an entry a template query brought): neutral, never the data.
   * Nothing by default. Such a page is never stored in the cache.
   */
  readonly fallback?: NodeRender;
}

/** The page cache, for what the plugin's blocks loaded (ADR 0036). */
export interface PluginPages {
  /** Drops the pages whose blocks declared these tags. */
  invalidate(...tags: string[]): void;
}

/**
 * The site's public data a plugin gets without a permission (ADR 0034): what
 * every public page already shows.
 */
export interface PluginSite {
  /** `siteName`, or `null` when it is not set. */
  readonly name: string | null;
  /** `site.tagline`, or `null` when it is empty. */
  readonly tagline: string | null;
  /** `maps.urlTemplate`: the "View on map" link, with `{lat}` and `{lng}` (`mapUrl`). */
  readonly mapLinkTemplate: string;
  /** `CMS_BASE_URL`, without a trailing slash. */
  readonly url: string;
  readonly locale: string;
}

/** The public page a plugin adds to the head of (`render:head`, ADR 0038). */
export interface PluginHeadPage {
  /** The page's path, such as `/blog/hello`. */
  readonly path: string;
  /** Its canonical URL. */
  readonly url: string;
  readonly locale: string;
  /** What the route shows: `entry`, `term`, `archive`, `front-page`, `index-page`… */
  readonly kind: string;
  /** The entry it shows, read with `context.content` when more is needed. */
  readonly entry: {
    readonly id: string;
    readonly collection: string;
    readonly slug: string;
  } | null;
  readonly term: { readonly id: string; readonly taxonomy: string; readonly slug: string } | null;
}

/**
 * What the page's entry shows (ADR 0048), resolved by the core: data, never
 * a policy. Shortening the summary, picking an image's variant, or what to
 * use when the SEO group is empty is the plugin's choice.
 */
export interface PluginHeadEntry {
  /** Its collection's roles (ADR 0046). */
  readonly roles: { readonly index: boolean; readonly frontPage: boolean };
  /** Its summary and image (ADR 0046). */
  readonly preview: EntryPreview;
  /** Its SEO group, when its collection has one of that shape and it is public. */
  readonly seo: EntrySeo | null;
}

/** The page a plugin adds to the head of, with what it shows (`render:head`, ADR 0048). */
export interface PluginHeadData extends PluginHeadPage {
  readonly site: {
    /** The site's name, else its host: what the page's title ends with. */
    readonly name: string;
    /** `site.tagline`, or `null` when it is empty. */
    readonly tagline: string | null;
  };
  /**
   * The page's own label, as its `<title>` starts: the entry's title, the
   * term's name or the listing's label; `null` when it has none, as on the
   * front page.
   */
  readonly label: string | null;
  /** What the entry shows; `null` on a page without one. */
  readonly shown: PluginHeadEntry | null;
  /** The term's description, on a term's page. */
  readonly termDescription: string | null;
}

/**
 * What a plugin adds to public pages' `<head>` (ADR 0038): meta, links and
 * JSON-LD as data, which the core checks, serializes and escapes. Runs when
 * a page renders (a cached page keeps it), with a second at most.
 */
export type PluginHead = (
  page: PluginHeadData,
  context: PluginContext,
) => readonly HeadElement[] | Promise<readonly HeadElement[]>;

/** A one-off job to queue: when, and a key that keeps one of a kind queued. */
export interface EnqueueOptions {
  /** When it may run; now by default. */
  readonly runAt?: Date;
  /**
   * One job per name and key: queueing it again while it waits changes
   * nothing (an order's confirmation, sent once).
   */
  readonly key?: string;
}

/**
 * Its scheduled jobs (ADR 0041). Needs `jobs`. A job runs at least once:
 * after a crash it may run again, so its handler must be idempotent.
 */
export interface PluginJobs {
  /**
   * Queues a one-off job of the module's `jobs`, with a JSON payload of at
   * most 64 KB. A recurring job is queued by the core.
   */
  enqueue(
    name: string,
    payload?: unknown,
    options?: EnqueueOptions,
  ): Promise<{ readonly id: string; readonly created: boolean }>;
}

/** How long the core may keep a message waiting to be delivered. */
export interface MailSendOptions {
  /**
   * After this, a message not yet delivered is dropped, never sent: the
   * retention of the data it carries (a form's submissions). The core keeps
   * none longer than 7 days.
   */
  readonly keepUntil?: Date;
}

/**
 * Mail from the site's address (`mail:send`, ADR 0059). The core queues the
 * message and retries it; it never fails the caller for the transport. The
 * sender is always the site's, no header can be added, and the body is plain
 * text. Each plugin may send `mail.maxPerHour` messages an hour (100 by
 * default). Recipients must come from what an admin set, never from a
 * visitor: a visitor's address may only go in `replyTo`.
 */
export interface PluginMail {
  /**
   * Validates and queues a message. Throws a validation error on an invalid
   * message, and a conflict when no transport is configured or the plugin
   * sent its messages for the hour.
   */
  send(message: MailMessageInput, options?: MailSendOptions): Promise<void>;
}

/** Links to the site's public pages; no permission: they are public (ADR 0034). */
export interface PluginLinks {
  /**
   * The public path of an entry: published, outside the trash and of a
   * collection served now (`/` for the front page); otherwise `null`.
   */
  entryPath(id: string): Promise<string | null>;
}

export interface PluginContext {
  readonly plugin: { readonly name: string; readonly version: string };
  /** No permission. */
  readonly links: PluginLinks;
  readonly logger: PluginLogger;
  /** Needs `jobs`. */
  readonly jobs: PluginJobs;
  /** Needs `http:fetch`. */
  readonly http: PluginHttp;
  /** Needs `mail:send`. */
  readonly mail: PluginMail;
  /** Needs `redirects`. */
  readonly redirects: PluginRedirects;
  /** The cache of the pages its blocks loaded data for; no permission. */
  readonly pages: PluginPages;
  /** Needs `settings`. */
  readonly settings: PluginSettings;
  /** Needs `tables`. */
  readonly tables: PluginTables;
  /** Needs `content:read` or `content:write`, for the collections listed. */
  readonly content: PluginContent;
  /** Needs `media:read` or `media:write`. */
  readonly media: PluginMedia;
}

/** A job of the module (ADR 0041): one-off, queued by the plugin, or recurring. */
export interface PluginJob {
  /**
   * Runs one attempt with its payload. A throw fails the attempt, which is
   * retried with backoff; after the last one the job is dead, shown in
   * System with "Retry". `signal` aborts when the attempt times out.
   */
  run(payload: unknown, context: PluginContext, signal: AbortSignal): void | Promise<void>;
  /** A recurring job: the milliseconds between the end of a run and the next, at least a minute. */
  readonly every?: number;
  /** Attempts before the job is dead: 1 to 10, 5 by default. */
  readonly maxAttempts?: number;
}

/** The default export of a plugin's module (ADR 0033), declared in its `plugin.json`. */
export interface PluginDefinition {
  /** Runs when the plugin is activated, after its migrations; a throw leaves it deactivated. */
  activate?(context: PluginContext): void | Promise<void>;
  /** Runs when it is deactivated; its data stays. */
  deactivate?(context: PluginContext): void | Promise<void>;
  /**
   * The value of each visitor dimension `plugin.json` declares (ADR 0042),
   * by its name there; needs `cache:visitor`.
   */
  visitor?: Readonly<Record<string, PluginVisitorResolver>>;
  /**
   * The render of each block `plugin.json` declares, by its name there
   * (ADR 0036): a Preact component, given the node (its attrs validated) and
   * the context of the rich text, which resolves its images.
   */
  blocks?: Readonly<Record<string, PluginBlock>>;
  /**
   * Its API (ADR 0038), under `/api/plugins/<plugin>`; needs `api:routes`.
   * Served while it runs; a deactivated plugin's routes answer 404.
   */
  routes?: readonly PluginRoute[];
  /** Adds to the head of public pages (ADR 0038); needs `render:head`. */
  head?: PluginHead;
  /** Its public forms (ADR 0040); needs `forms:public`. */
  forms?: readonly PluginForm[];
  /** The antispam hook of every public form, while it runs (ADR 0040); needs `forms:public`. */
  antispam?: PluginAntispam;
  /** Its incoming webhooks (ADR 0040); needs `webhooks:incoming`. */
  webhooks?: readonly PluginWebhook[];
  /** Its jobs (ADR 0041), by name; needs `jobs`. A deactivated plugin's jobs wait. */
  jobs?: Readonly<Record<string, PluginJob>>;
}

const optionalFunction = z
  .custom<(...args: never[]) => unknown>((value) => typeof value === "function", {
    message: "Expected a function",
  })
  .optional();

/** Strict, so a misspelt hook (`activte`) is an error instead of a hook that never runs. */
const PluginDefinitionSchema = z.strictObject({
  activate: optionalFunction,
  deactivate: optionalFunction,
  blocks: z
    .record(
      BlockNameSchema,
      z.strictObject({
        render: z.custom<PluginBlockRender>((value) => typeof value === "function", {
          message: "Expected a render component",
        }),
        load: z
          .custom<NonNullable<PluginBlock["load"]>>((value) => typeof value === "function", {
            message: "Expected an async function",
          })
          .optional(),
        fallback: z
          .custom<NodeRender>((value) => typeof value === "function", {
            message: "Expected a render component",
          })
          .optional(),
      }),
    )
    .optional(),
  visitor: z
    .record(
      z.string(),
      z.custom<PluginVisitorResolver>((value) => typeof value === "function", {
        message: "Expected a function",
      }),
    )
    .optional(),
  routes: PluginRoutesSchema.optional(),
  webhooks: PluginWebhooksSchema.optional(),
  forms: PluginFormsSchema.optional(),
  head: z
    .custom<PluginHead>((value) => typeof value === "function", { message: "Expected a function" })
    .optional(),
  antispam: z
    .custom<PluginAntispam>((value) => typeof value === "function", {
      message: "Expected a function",
    })
    .optional(),
  jobs: z
    .record(
      z
        .string()
        .regex(/^[a-z][a-zA-Z0-9]*$/, "Use camelCase, e.g. sendDigest")
        .max(40),
      z.strictObject({
        run: z.custom<PluginJob["run"]>((value) => typeof value === "function", {
          message: "Expected a function",
        }),
        every: z
          .int()
          .min(60_000)
          .max(31 * 24 * 60 * 60 * 1000)
          .optional(),
        maxAttempts: z.int().min(1).max(10).optional(),
      }),
    )
    .optional(),
});

/**
 * Defines a plugin. The definition is checked now; the core checks again at
 * activation that it matches what `plugin.json` declares (ADR 0033).
 */
export function definePlugin<const T extends PluginDefinition>(definition: T): T {
  const result = PluginDefinitionSchema.safeParse(definition);
  if (!result.success) throw new DefinitionError("plugin", result.error);
  return definition;
}
