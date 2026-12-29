import { createHash } from "node:crypto";
import {
  type ApplyResult,
  acquireLease,
  applyMigration,
  canonicalJson,
  countPublishedWithout,
  countTermAssignments,
  countTerms,
  type Database,
  type DefinitionRow,
  definitionHash,
  deleteTaxonomyDefinition,
  deleteTaxonomyTerms,
  deleteTermRoutes,
  describeCollection,
  describeSingleton,
  type EntriesRepository,
  entriesRepository,
  type FieldRename,
  flattenTerms,
  isDestructiveStep,
  listDefinitions,
  type MigrationPlan,
  type MigrationPreview,
  type OptionChange,
  planMigration,
  previewMigration,
  releaseLease,
  renamesFromCode,
  type SingletonRepository,
  type SnapshotReference,
  sessionOf,
  singletonRepository,
  snapshotDatabase,
  type TableSet,
  transaction,
  uuidv7,
  writeTaxonomyDefinition,
} from "@coreleaf/db";
import {
  archivePathOf,
  type Collection,
  type CollectionInput,
  CollectionSchema,
  type ContentRegistry,
  findReferenceIssues,
  pluginSettingKey,
  routePatternOf,
  type Singleton,
  type SingletonInput,
  SingletonSchema,
  type Taxonomy,
  type TaxonomyInput,
  TaxonomySchema,
  type Unavailable,
} from "@coreleaf/schema";
import type { z } from "zod";
import {
  type AccessOptions,
  type Actor,
  type CapabilityRegistry,
  createCapabilityRegistry,
  SYSTEM_ACTOR,
} from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import { indexContentMedia } from "./content-media.ts";
import {
  CmsError,
  ConflictError,
  MigrationError,
  NotFoundError,
  ValidationError,
  type ValidationIssue,
} from "./errors.ts";
import {
  declaredSlugs,
  expandCollection,
  expandSingleton,
  type PluginDefinitionSet,
  type PluginDefinitionsPhase,
  refusedPluginStep,
} from "./plugin-definitions.ts";
import { baseContent } from "./rich-text.ts";
import { createRouteSync, type RoutesPreview } from "./routes.ts";
import { updateSearchLabels } from "./search-labels.ts";
import { recordSiteNotices, siteNoticeSources } from "./site-notices.ts";
import { reconcileTermRoutes, reservedTaxonomy, termRouteConflicts } from "./term-routes.ts";

/** The source of a taxonomy's notices in the site notices. */
const TAXONOMY_NOTICES = "taxonomy:";
const taxonomyNotices = (slug: string) => `${TAXONOMY_NOTICES}${slug}`;

export type DefinitionSource = "code" | "runtime" | "plugin";
export type DefinitionKind = "collection" | "singleton" | "taxonomy";

export interface RegisteredCollection {
  collection: Collection;
  source: DefinitionSource;
  /** The plugin that declares it, when `source` is `plugin` (ADR 0044). */
  owner?: string;
  tables: TableSet;
  repository: EntriesRepository;
}

export interface RegisteredSingleton {
  singleton: Singleton;
  source: DefinitionSource;
  /** The plugin that declares it, when `source` is `plugin` (ADR 0044). */
  owner?: string;
  tables: TableSet;
  repository: SingletonRepository;
}

export interface RegisteredTaxonomy {
  taxonomy: Taxonomy;
  source: DefinitionSource;
  /** The plugin that declares it, when `source` is `plugin` (ADR 0044). */
  owner?: string;
}

/** The dry run of a taxonomy change (ADR 0013). */
export interface TaxonomyPreview {
  /** Terms that lose their parent (hierarchical → flat). */
  termsLosingParent: number;
  /** Terms deleted with the taxonomy. */
  termsDeleted: number;
  destructive: boolean;
}

export type TaxonomyChangeResult =
  | { status: "unchanged" }
  | { status: "needsConfirmation"; preview: TaxonomyPreview }
  | { status: "applied"; preview: TaxonomyPreview };

/**
 * The answer of a runtime change: `planned` for a dry run; `planChanged` when
 * `expectedPlanHash` no longer matches the plan computed under the schema
 * lock, which is returned so that it can be shown again. `planHash` names the
 * plan: send it back as `expectedPlanHash` to apply exactly that plan.
 */
export type PlannedResult<Applied, Preview> = (
  | Applied
  | { status: "planned"; preview: Preview }
  | { status: "planChanged"; preview: Preview }
) & { planHash: string };

/** A runtime change of a definition needs `collections:manage` (ADR 0009). */
export interface ChangeOptions extends AccessOptions {
  renames?: FieldRename[] | undefined;
  optionChanges?: OptionChange[] | undefined;
  /** Confirms the destructive steps shown by the dry run. */
  confirm?: boolean | undefined;
  /** Plan only: answer `planned` with the dry run and its `planHash`, changing nothing. */
  dryRun?: boolean | undefined;
  /** Apply only the plan of this hash; otherwise answer `planChanged` with the new plan. */
  expectedPlanHash?: string | undefined;
}

export interface DefinitionRegistry<Registered, Input, Result> {
  get(slug: string): Registered | undefined;
  /** Like `get`, but throws `NotFoundError`. */
  require(slug: string): Registered;
  list(): Registered[];
  /** Creates a definition from the admin (source `runtime`). */
  create(input: Input, options: ChangeOptions): Promise<Result>;
  /** Changes a runtime definition. Code definitions change in code. */
  update(slug: string, input: Input, options: ChangeOptions): Promise<Result>;
  /** Removes a runtime definition with its content; destructive, needs `confirm`. */
  remove(slug: string, options: ChangeOptions): Promise<Result>;
}

/** The definitions an import wants to exist at runtime (ADR 0010). */
export interface DefinitionSet {
  collections: readonly CollectionInput[];
  singletons: readonly SingletonInput[];
  taxonomies: readonly TaxonomyInput[];
}

export interface ImportDefinitionsOptions extends AccessOptions {
  /** Confirms the destructive steps shown by the dry run. */
  confirm?: boolean | undefined;
  /** Removes runtime definitions that are not in the set, with their content. */
  prune?: boolean | undefined;
  /** Only plan: nothing changes. */
  dryRun?: boolean | undefined;
  /**
   * Runs once every change is planned and before any is applied, holding the
   * schema lock: `false` stops the import there, as a plan. The config
   * service checks its plan hash here (D3 of phase 2 task 10).
   */
  decide?: ((items: ImportItem[]) => Promise<boolean>) | undefined;
  /**
   * Runs after the definitions are planned or applied, still holding the
   * schema lock, so related work (the config service's settings) is
   * serialized with the import.
   */
  whileLocked?: ((result: ImportResult) => Promise<void>) | undefined;
}

/**
 * What an import does to one definition. `keep` is a runtime definition
 * missing from the set, kept because `prune` was not given.
 */
export type ImportAction = "create" | "update" | "remove" | "unchanged" | "keep";

export interface ImportItem {
  kind: DefinitionKind;
  slug: string;
  action: ImportAction;
  /** Removes or rewrites data; needs `confirm`. */
  destructive: boolean;
  /** Why it cannot be applied as it is. */
  problems: string[];
  migration?: MigrationPreview | undefined;
  taxonomy?: TaxonomyPreview | undefined;
  routes?: RoutesPreview | undefined;
}

export type ImportResult =
  | { status: "unchanged" | "planned"; items: ImportItem[] }
  | { status: "needsConfirmation" | "notApplicable"; items: ImportItem[] }
  | { status: "applied"; items: ImportItem[]; snapshot: SnapshotReference };

/**
 * An import that failed after some definitions were applied. Running the
 * same import again applies the rest: applied items are then unchanged.
 */
export class ImportFailedError extends CmsError {
  readonly applied: { kind: DefinitionKind; slug: string }[];
  readonly snapshot: SnapshotReference;

  constructor(
    applied: { kind: DefinitionKind; slug: string }[],
    snapshot: SnapshotReference,
    cause: unknown,
  ) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      "import_failed",
      `The import stopped after applying ${applied.length} definition(s): ${reason}. Run it again to apply the rest; a copy of the database from before the import is at ${snapshotPlace(snapshot)}`,
    );
    this.cause = cause;
    this.applied = applied;
    this.snapshot = snapshot;
  }
}

function snapshotPlace(snapshot: SnapshotReference): string {
  return snapshot.dialect === "sqlite"
    ? snapshot.file
    : `schema ${snapshot.schema} (${snapshot.tables.length} tables)`;
}

/** The lease that serializes schema changes across processes (ADR 0010). */
const SCHEMA_LEASE = "schema";
const LEASE_TTL_MS = 5 * 60_000;
const DEFAULT_LOCK_WAIT_MS = 10_000;

export interface SchemaRegistry {
  collections: DefinitionRegistry<RegisteredCollection, CollectionInput, CollectionChangeResult>;
  singletons: DefinitionRegistry<RegisteredSingleton, SingletonInput, SingletonChangeResult>;
  taxonomies: DefinitionRegistry<RegisteredTaxonomy, TaxonomyInput, RuntimeTaxonomyChangeResult>;
  /**
   * Stored definitions with source `code` that the current code no longer
   * defines. Their tables and content are kept; they are not served.
   */
  detached(): DetachedDefinition[];
  /**
   * Whether the public site serves a collection or taxonomy (ADR 0044): a
   * plugin's, while the plugin is not running, keeps its content and its
   * routes, and is not served. The one predicate of every public reader.
   */
  isServed(kind: DefinitionKind, slug: string): boolean;
  /**
   * The site's index (ADR 0046): the served collection with the `index`
   * role, or `null`. What the front page and the posts page list, and
   * `/feed.xml` serves.
   */
  indexCollection(): string | null;
  /** Whether entries of a collection may be the front page or the posts page (`frontPage`). */
  canBeFrontPage(slug: string): boolean;
  /**
   * The collection whose URL pattern follows a plugin's setting, by the
   * setting's key (`plugin.<name>.<setting>`, ADR 0047), or `null`.
   */
  patternSettingOf(key: string): string | null;
  /** The hierarchy a collection's entries render with (ADR 0046); `single` by default. */
  templatesOf(slug: string): "page" | "single";
  /** Plugins' content types (ADR 0044). */
  plugins: PluginDefinitionsRegistry;
  /**
   * Makes the runtime definitions match a set (ADR 0010): plans every
   * change against the registry as it will be after the import, then applies
   * taxonomies, singletons and collections in that order, after a snapshot
   * of the database. Needs `collections:manage`.
   */
  importDefinitions(set: DefinitionSet, options: ImportDefinitionsOptions): Promise<ImportResult>;
  /**
   * The dry run of a new URL pattern for a collection defined in code (the
   * posts permalink, a setting; ADR 0016, ADR 0025), or for a plugin's
   * collection whose pattern follows one of its settings (ADR 0047):
   * `undefined` when it does not change. A hand-written slug that would
   * collide is a `ConflictError`.
   */
  previewRoutePattern(slug: string, pattern: string): Promise<RoutesPreview | undefined>;
  /**
   * Changes the URL pattern of a collection defined in code and recomputes
   * its routes. When published entries move, it needs `confirm`, otherwise
   * `MigrationError` carries the dry run. Callers check access; `lockHeld`
   * is for callers that hold the schema lock (an import).
   */
  setRoutePattern(slug: string, pattern: string, options: RoutePatternOptions): Promise<void>;
  /**
   * Brings the search labels of every collection up to date under the schema
   * lease (see `updateSearchLabels`): at boot, and after a change of
   * collections when `searchLabelsInBackground` is on. Returns what it
   * labelled; nothing when every collection is current.
   */
  updateSearchLabels(
    options?: SearchLabelOptions,
  ): Promise<{ collection: string; entries: number }[]>;
  /**
   * Registers the media of the rich text already stored, once, under the
   * schema lease (see `indexContentMedia`). The server runs it before serving:
   * until then, media in use could be deleted.
   */
  indexContentMedia(options?: ContentMediaOptions): Promise<number | null>;
  /** Resolves once the work started in the background (search labels) is done. */
  settled(): Promise<void>;
  /**
   * A number that changes whenever a definition is created, changed or
   * removed in this process: a key for what is computed from the
   * definitions, such as the notices of the theme's queries.
   */
  revision(): number;
}

/** A definition no longer served: its code left `cms.config.ts`, or its plugin was uninstalled. */
export interface DetachedDefinition {
  kind: DefinitionKind;
  slug: string;
  /** The uninstalled plugin that declared it. */
  owner?: string;
}

export interface PluginDefinitionsRegistry {
  /**
   * Claims a plugin's slugs (ADR 0044): at install, before anything is
   * created, so nothing else takes them. A slug that `cms.config.ts`, the
   * admin or another plugin holds is a `ConflictError`. The plugin's own
   * definitions kept from an uninstall are served again.
   */
  claim(owner: string, set: PluginDefinitionSet): Promise<void>;
  /** Uninstalling, keeping the content: its definitions stay, detached, with their owner. */
  detach(owner: string): Promise<void>;
  /**
   * Refuses to run a plugin whose collections would make a second served
   * index (ADR 0046), naming the collection that has the role. Called before
   * its `activate`.
   */
  checkRunnable(owner: string): void;
  /** Whether the plugin runs: its collections and taxonomies are served while it does. */
  setRunning(owner: string, running: boolean): void;
  /** The definitions a plugin holds, served or detached. */
  owned(owner: string): { kind: DefinitionKind; slug: string; detached: boolean }[];
  /** Its definitions in use, as a set: what an undo returns to. */
  current(owner: string): PluginDefinitionSet;
  /**
   * The dry run of a phase (expand/contract, ADR 0044) from the definitions
   * in use. `contract` from the definitions before an update shows the whole
   * change. Steps a plugin cannot take are its problems.
   */
  plan(
    owner: string,
    set: PluginDefinitionSet,
    phase: PluginDefinitionsPhase,
  ): Promise<ImportItem[]>;
  /** Plans again under the schema lock and applies; destructive steps need `confirm`. */
  apply(
    owner: string,
    set: PluginDefinitionSet,
    phase: PluginDefinitionsPhase,
    options: { confirm: boolean },
  ): Promise<ImportItem[]>;
}

export interface SearchLabelOptions {
  batchSize?: number | undefined;
  /** Runs after each batch, once the lease is renewed (tests stop a run with it). */
  afterBatch?: (() => Promise<void>) | undefined;
}

export interface ContentMediaOptions {
  /** Which attributes are media. Default: the base nodes. */
  content?: ContentRegistry | undefined;
  batchSize?: number | undefined;
  /** Runs after each batch, once the lease is renewed (tests stop a run with it). */
  afterBatch?: (() => Promise<void>) | undefined;
}

export interface RoutePatternOptions {
  confirm?: boolean | undefined;
  lockHeld?: boolean | undefined;
}

export interface SchemaRegistryOptions {
  database: Database;
  /**
   * After a change of collections (create, update, import), update their
   * search labels in the background. The server turns it on; tests call
   * `updateSearchLabels` themselves.
   */
  searchLabelsInBackground?: boolean | undefined;
  /** Definitions in code (`cms.config.ts`, plugins). Applied at boot. */
  collections?: readonly CollectionInput[] | undefined;
  singletons?: readonly SingletonInput[] | undefined;
  taxonomies?: readonly TaxonomyInput[] | undefined;
  /**
   * Confirms destructive changes of code definitions. Without it, a
   * destructive change refuses the boot (ADR 0007, ADR 0013).
   */
  confirmDestructive?: boolean | undefined;
  /** Snapshot folder for SQLite migrations; see `ApplyOptions`. */
  snapshotDirectory?: string | undefined;
  /**
   * The content types each installed plugin declares, by package name
   * (ADR 0044): their slugs are claimed from the boot. Their definitions are
   * applied when the plugin is activated, not here.
   */
  pluginDefinitions?: ReadonlyMap<string, PluginDefinitionSet> | undefined;
  /** Roles and capabilities (ADR 0009). Default: the built-in roles. */
  capabilities?: CapabilityRegistry | undefined;
  /**
   * Definitions that are disabled on purpose (e.g. posts, ADR 0016), with
   * what a reference to them should tell the reader to do. Detached
   * definitions get a generic hint.
   */
  unavailable?: Unavailable | undefined;
  /** Notices about the boot, such as `renamedFrom` that can be removed. Default: console. */
  logger?: RegistryLogger | undefined;
  /**
   * Told after a committed change of a definition or of a collection's
   * routing (ADR 0028). Dry runs and refused changes tell nothing.
   */
  changes?: ChangeEvents | undefined;
  /** Clock, for tests. */
  now?: (() => Date) | undefined;
  /**
   * How long a change waits for the schema lock held by another process
   * (an import) before it is refused. Default: 10 seconds.
   */
  lockWaitMs?: number | undefined;
}

export interface RegistryLogger {
  info(message: string): void;
  warn(message: string): void;
}

/**
 * The result of a collection change: the migration result plus, when the URL
 * pattern changes, what happens to the routes of its published entries.
 */
export type CollectionChangeResult = PlannedResult<ApplyResult, MigrationPreview> & {
  routes?: RoutesPreview | undefined;
  notices?: CollectionNotices | undefined;
};

/** What a collection change leaves behind without blocking it (dry run, D4 and D5 of task 9). */
export interface CollectionNotices {
  /** Fields made required: published entries without a value stay published. */
  requiredWithoutValue: { field: string; entries: number }[];
  /** Taxonomies no longer supported: their assignments are kept, hidden. */
  hiddenAssignments: { taxonomy: string; assignments: number }[];
}

export type SingletonChangeResult = PlannedResult<ApplyResult, MigrationPreview>;
export type RuntimeTaxonomyChangeResult = PlannedResult<TaxonomyChangeResult, TaxonomyPreview>;

/**
 * The hash of a dry run: steps, counts and the definitions' hashes. The
 * failing values themselves are left out; their number is in.
 */
export function planHashOf(value: unknown): string {
  const stripped = JSON.parse(
    JSON.stringify(value, (key, v: unknown) => (key === "failures" ? undefined : v)),
  ) as unknown;
  return createHash("sha256").update(canonicalJson(stripped)).digest("hex");
}

/** `planChanged` when the caller expected another plan. */
const staleExpectation = (change: ChangeOptions, planHash: string) =>
  change.expectedPlanHash !== undefined && change.expectedPlanHash !== planHash;

function parseDefinition<T extends z.ZodType>(
  schema: T,
  input: unknown,
  path: (string | number)[],
): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ValidationError(
    result.error.issues.map((issue) => ({
      path: [...path, ...issue.path.map((p) => (typeof p === "symbol" ? String(p) : p))],
      message: issue.message,
    })),
  );
}

/** Where a definition comes from, with its plugin when it is one's. */
interface Origin {
  source: DefinitionSource;
  owner?: string | undefined;
}

const RUNTIME: Origin = { source: "runtime" };
const ownerOf = (origin: Origin) => (origin.owner === undefined ? {} : { owner: origin.owner });

function registerCollection(
  collection: Collection,
  source: DefinitionSource,
  owner?: string,
): RegisteredCollection {
  const tables = describeCollection(collection);
  return {
    collection,
    source,
    ...(owner !== undefined && { owner }),
    tables,
    repository: entriesRepository(tables),
  };
}

function registerSingleton(
  singleton: Singleton,
  source: DefinitionSource,
  owner?: string,
): RegisteredSingleton {
  const tables = describeSingleton(singleton);
  return {
    singleton,
    source,
    ...(owner !== undefined && { owner }),
    tables,
    repository: singletonRepository(tables),
  };
}

function migrationFailure(
  kind: DefinitionKind,
  slug: string,
  result: ApplyResult,
): MigrationError | null {
  if (result.status === "needsConfirmation") {
    return new MigrationError(
      `The change to ${kind} "${slug}" removes or rewrites data and needs confirmation`,
      "migration_needs_confirmation",
      result,
    );
  }
  if (result.status === "notApplicable") {
    return new MigrationError(
      `The change to ${kind} "${slug}" cannot be applied: ${result.preview.problems.join("; ")}`,
      "migration_not_applicable",
      result,
    );
  }
  return null;
}

interface State {
  collections: Map<string, RegisteredCollection>;
  singletons: Map<string, RegisteredSingleton>;
  taxonomies: Map<string, RegisteredTaxonomy>;
}

/**
 * At most one served collection is the site's index (ADR 0046): a second one
 * is refused, naming the collection that has the role.
 */
function checkIndex(state: State, served: (registered: RegisteredCollection) => boolean): void {
  const holders = [...state.collections.values()].filter(
    (registered) => registered.collection.index === true && served(registered),
  );
  const [holder, second] = holders;
  if (holder === undefined || second === undefined) return;
  const named = (registered: RegisteredCollection) =>
    registered.owner === undefined
      ? `"${registered.collection.slug}"`
      : `"${registered.collection.slug}" of ${registered.owner}`;
  throw ValidationError.at(
    ["collections", second.collection.slug, "index"],
    `Only one collection can be the site's index: ${named(holder)} already is, so ${named(second)} cannot be`,
    "index_taken",
  );
}

/** Pass 2 of ADR 0013: every reference checked against the complete set. */
function checkReferences(
  state: State,
  unavailable: Unavailable = {},
  served: (registered: RegisteredCollection) => boolean = () => true,
): void {
  checkIndex(state, served);
  for (const registered of state.collections.values()) {
    const { routing, slug } = registered.collection;
    if (routing !== undefined && routing !== false && routing.setting !== undefined) {
      if (registered.owner === undefined) {
        throw ValidationError.at(
          ["collections", slug, "routing", "setting"],
          "Only a plugin's collection has a URL pattern that follows a setting",
          "pattern_setting",
        );
      }
    }
  }
  const issues = findReferenceIssues(
    {
      collections: [...state.collections.values()].map((c) => c.collection),
      singletons: [...state.singletons.values()].map((s) => s.singleton),
      taxonomies: [...state.taxonomies.values()].map((t) => t.taxonomy),
    },
    unavailable,
  );
  if (issues.length > 0) {
    throw new ValidationError(
      issues.map(
        (issue): ValidationIssue => ({
          path: [issue.kind, issue.slug, ...issue.path],
          message: issue.message,
        }),
      ),
    );
  }
}

/** A definition that refers to one being removed (D7 of phase 2 task 9). */
export interface DefinitionDependent {
  kind: "collection" | "singleton";
  slug: string;
  /** The field that refers to it (`seo.author`), or `null` for `supports.taxonomies`. */
  field: string | null;
}

/** The field path of a reference issue: `["fields", 2, "fields", 0, "to"]` → `seo.author`. */
function fieldPathOf(
  fields: readonly { name: string; fields?: unknown }[],
  path: (string | number)[],
) {
  const names: string[] = [];
  let list: readonly { name: string; fields?: unknown }[] | undefined = fields;
  for (let i = 0; i + 1 < path.length && path[i] === "fields"; i += 2) {
    const field: { name: string; fields?: unknown } | undefined = list?.[Number(path[i + 1])];
    if (field === undefined) break;
    names.push(field.name);
    list = Array.isArray(field.fields) ? (field.fields as { name: string }[]) : undefined;
  }
  return names.length === 0 ? null : names.join(".");
}

/** Refuses to remove a definition that others refer to, naming them. */
function checkNoDependents(state: State, kind: "collection" | "taxonomy", slug: string): void {
  const issues = findReferenceIssues({
    collections: [...state.collections.values()].map((c) => c.collection),
    singletons: [...state.singletons.values()].map((s) => s.singleton),
    taxonomies: [...state.taxonomies.values()].map((t) => t.taxonomy),
  });
  if (issues.length === 0) return;
  const dependents: DefinitionDependent[] = issues.map((issue) => {
    const holder =
      issue.kind === "collection"
        ? state.collections.get(issue.slug)?.collection
        : state.singletons.get(issue.slug)?.singleton;
    return {
      kind: issue.kind,
      slug: issue.slug,
      field: holder === undefined ? null : fieldPathOf(holder.fields, issue.path),
    };
  });
  const names = [...new Set(dependents.map((d) => `${d.kind} "${d.slug}"`))].join(", ");
  throw new ConflictError(`The ${kind} "${slug}" is used by ${names}; change them first`, [], {
    reason: "in_use",
    dependents,
  });
}

function withEntry<K, V>(map: Map<K, V>, key: K, value: V | undefined): Map<K, V> {
  const copy = new Map(map);
  if (value === undefined) copy.delete(key);
  else copy.set(key, value);
  return copy;
}

/**
 * Loads collections, singletons and taxonomies (ADR 0007, ADR 0013). Pass 1
 * registers every definition from code and from the store without resolving
 * references; pass 2 checks all references against the complete set; then
 * the code definitions are applied.
 */
export async function createSchemaRegistry(
  options: SchemaRegistryOptions,
): Promise<SchemaRegistry> {
  const { database } = options;
  const session = sessionOf(database);
  const state: State = { collections: new Map(), singletons: new Map(), taxonomies: new Map() };
  const detached: DetachedDefinition[] = [];
  /** Slugs plugins hold (`<kind>:<slug>` → package): stored, or declared by an installed plugin. */
  const claims = new Map<string, string>();
  const claimKey = (kind: DefinitionKind, slug: string) => `${kind}:${slug}`;
  /** Plugins that run: their collections and taxonomies are served (ADR 0044). */
  const running = new Set<string>();
  /** A collection the public site serves: the core's, or a running plugin's (ADR 0044). */
  const servedCollection = (registered: RegisteredCollection) =>
    registered.owner === undefined || running.has(registered.owner);
  let servedRevision = 0;
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const logger: RegistryLogger = options.logger ?? console;
  const now = options.now ?? (() => new Date());
  const routes = createRouteSync({ collection: (slug) => state.collections.get(slug), now });
  /** Disabled definitions with their hints, plus detached ones (ADR 0016). */
  function unavailable(): Unavailable {
    const hint = "is no longer defined in code; define it again or remove the reference";
    const of = (kind: DefinitionKind, given: ReadonlyMap<string, string> | undefined) => {
      const map = new Map<string, string>();
      for (const item of detached) {
        if (item.kind !== kind) continue;
        map.set(
          item.slug,
          item.owner === undefined
            ? hint
            : `belongs to the uninstalled plugin "${item.owner}"; install it again or remove the reference`,
        );
      }
      for (const [slug, text] of given ?? []) map.set(slug, text);
      return map;
    };
    return {
      collections: of("collection", options.unavailable?.collections),
      taxonomies: of("taxonomy", options.unavailable?.taxonomies),
    };
  }
  const requireManage = (actor: Actor) =>
    capabilities.require(
      actor,
      "collections:manage",
      "change collections, singletons and taxonomies",
    );

  // Pass 1: register without resolving references.
  const code = {
    taxonomy: (options.taxonomies ?? []).map((input, i) =>
      parseDefinition(TaxonomySchema, input, ["taxonomies", i]),
    ),
    singleton: (options.singletons ?? []).map((input, i) =>
      parseDefinition(SingletonSchema, input, ["singletons", i]),
    ),
    collection: (options.collections ?? []).map((input, i) =>
      parseDefinition(CollectionSchema, input, ["collections", i]),
    ),
  };
  const stored: Record<DefinitionKind, DefinitionRow[]> = {
    taxonomy: await listDefinitions(session, "taxonomy"),
    singleton: await listDefinitions(session, "singleton"),
    collection: await listDefinitions(session, "collection"),
  };
  const installedPlugins = options.pluginDefinitions ?? new Map<string, PluginDefinitionSet>();
  for (const kind of ["taxonomy", "singleton", "collection"] as const) {
    for (const row of stored[kind]) {
      if (row.source === "plugin" && row.owner !== null) {
        claims.set(claimKey(kind, row.slug), row.owner);
      }
    }
  }
  for (const [owner, set] of installedPlugins) {
    for (const { kind, slug } of declaredSlugs(set)) {
      const holder = claims.get(claimKey(kind, slug));
      if (holder !== undefined && holder !== owner) {
        logger.warn(
          `The plugin "${owner}" declares the ${kind} "${slug}", which belongs to the plugin "${holder}": it is not claimed`,
        );
        continue;
      }
      claims.set(claimKey(kind, slug), owner);
    }
  }
  for (const kind of ["taxonomy", "singleton", "collection"] as const) {
    const seen = new Set<string>();
    const storedBySlug = new Map(stored[kind].map((row) => [row.slug, row]));
    for (const definition of code[kind]) {
      if (seen.has(definition.slug)) {
        throw new ConflictError(`The ${kind} "${definition.slug}" is defined twice in code`);
      }
      seen.add(definition.slug);
      const holder = claims.get(claimKey(kind, definition.slug));
      if (holder !== undefined) {
        // A deployment error: two owners for one set of entries is worse than not starting.
        throw new ConflictError(
          `The ${kind} "${definition.slug}" of cms.config.ts belongs to the plugin "${holder}" (installed, or uninstalled keeping its content): give it another slug in cms.config.ts`,
          [],
          { reason: "plugin_slug", plugin: holder },
        );
      }
      if (storedBySlug.get(definition.slug)?.source === "runtime") {
        throw new ConflictError(
          `The ${kind} "${definition.slug}" is defined in code and was also created at runtime`,
        );
      }
    }
    for (const row of stored[kind]) {
      if (seen.has(row.slug)) continue;
      if (row.source === "plugin") {
        const owner = row.owner ?? "";
        if (!installedPlugins.has(owner)) {
          detached.push({ kind, slug: row.slug, owner });
          continue;
        }
        const path = [`${kind}:${row.slug}`];
        if (kind === "taxonomy") {
          const taxonomy = parseDefinition(TaxonomySchema, row.definition, path);
          state.taxonomies.set(row.slug, { taxonomy, source: "plugin", owner });
        } else if (kind === "singleton") {
          const singleton = parseDefinition(SingletonSchema, row.definition, path);
          state.singletons.set(row.slug, registerSingleton(singleton, "plugin", owner));
        } else {
          const collection = parseDefinition(CollectionSchema, row.definition, path);
          state.collections.set(row.slug, registerCollection(collection, "plugin", owner));
        }
        continue;
      }
      if (row.source === "code") {
        detached.push({ kind, slug: row.slug });
        continue;
      }
      const path = [`${kind}:${row.slug}`];
      if (kind === "taxonomy") {
        const taxonomy = parseDefinition(TaxonomySchema, row.definition, path);
        state.taxonomies.set(row.slug, { taxonomy, source: "runtime" });
      } else if (kind === "singleton") {
        const singleton = parseDefinition(SingletonSchema, row.definition, path);
        state.singletons.set(row.slug, registerSingleton(singleton, "runtime"));
      } else {
        const collection = parseDefinition(CollectionSchema, row.definition, path);
        state.collections.set(row.slug, registerCollection(collection, "runtime"));
      }
    }
  }
  for (const taxonomy of code.taxonomy)
    state.taxonomies.set(taxonomy.slug, { taxonomy, source: "code" });
  for (const singleton of code.singleton) {
    state.singletons.set(singleton.slug, registerSingleton(singleton, "code"));
  }
  for (const collection of code.collection) {
    state.collections.set(collection.slug, registerCollection(collection, "code"));
  }

  // Pass 2: references against the complete set.
  checkReferences(state, unavailable(), servedCollection);

  // Apply the code definitions.
  const storedDefinition = (kind: DefinitionKind, slug: string) =>
    stored[kind].find((row) => row.slug === slug)?.definition;
  for (const taxonomy of code.taxonomy) {
    const previous = storedDefinition("taxonomy", taxonomy.slug);
    const result = await changeTaxonomy(
      previous === undefined ? undefined : TaxonomySchema.parse(previous),
      taxonomy,
      "code",
      options.confirmDestructive === true,
    );
    if (result.status === "needsConfirmation") {
      throw new MigrationError(
        `The change to taxonomy "${taxonomy.slug}" removes the parent of ${result.preview.termsLosingParent} terms and needs confirmation`,
        "migration_needs_confirmation",
        result,
      );
    }
  }
  for (const kind of ["singleton", "collection"] as const) {
    for (const definition of code[kind]) {
      const stored = storedDefinition(kind, definition.slug);
      const previous =
        stored === undefined
          ? undefined
          : kind === "singleton"
            ? SingletonSchema.parse(stored)
            : CollectionSchema.parse(stored);
      // `renamedFrom` in code: rename, nothing left to do, or a conflict (ADR 0016).
      const fromCode = renamesFromCode(previous?.fields, definition.fields);
      if (fromCode.conflicts.length > 0) {
        throw new ConflictError(
          `The ${kind} "${definition.slug}" cannot apply renamedFrom: ${fromCode.conflicts.join("; ")}`,
        );
      }
      for (const notice of fromCode.stale) logger.warn(`${kind} "${definition.slug}": ${notice}`);
      const plan =
        kind === "singleton"
          ? planMigration(
              { kind, previous: previous as Singleton | undefined, next: definition as Singleton },
              { renames: fromCode.renames },
            )
          : planMigration(
              {
                kind,
                previous: previous as Collection | undefined,
                next: definition as Collection,
              },
              { renames: fromCode.renames },
            );
      const routing =
        kind === "collection"
          ? await routingChange(previous as Collection | undefined, definition as Collection)
          : undefined;
      if (routing !== undefined && routing.changed > 0 && options.confirmDestructive !== true) {
        throw new MigrationError(
          `The new URL pattern of collection "${definition.slug}" changes the address of ${routing.changed} published entries and needs confirmation`,
          "migration_needs_confirmation",
          {
            status: "needsConfirmation",
            preview: await previewMigration(database, plan),
            routes: routing,
          },
        );
      }
      // A `renamedFrom` in code confirms its own rename; any other destructive
      // step still needs `confirmDestructive`.
      const onlyDeclaredRenames =
        fromCode.renames.length > 0 &&
        plan.steps.every(
          (step) =>
            isDestructiveStep(step) === false ||
            step.op === "renameColumn" ||
            step.op === "renameTable",
        );
      const result = await applyMigration(database, plan, {
        source: "code",
        confirm: options.confirmDestructive === true || onlyDeclaredRenames,
        snapshotDirectory: options.snapshotDirectory,
      });
      const failure = migrationFailure(kind, definition.slug, result);
      if (failure !== null) throw failure;
      if (kind === "collection") {
        const collection = definition as Collection;
        if (routing !== undefined || (await routes.incomplete(session, collection))) {
          await transaction(database, (tx) => routes.rebuild(tx, collection));
        }
      }
    }
  }
  // Collections that are no longer served keep their content, not their URLs.
  for (const item of detached) {
    if (item.kind === "collection") await routes.drop(session, item.slug);
    if (item.kind === "taxonomy") await deleteTermRoutes(session, item.slug);
  }
  // Term pages missing or left over (an upgrade, a taxonomy defined at
  // runtime) are put right, writing only what differs. A term whose path
  // something else holds, or a taxonomy under a reserved prefix, starts
  // anyway: a notice in the config status, logged once when it appears.
  const collectionOf = (slug: string) => state.collections.get(slug);
  for (const { taxonomy } of state.taxonomies.values()) {
    await transaction(database, async (tx) => {
      const notices = await reconcileTermRoutes(tx, taxonomy, collectionOf);
      await recordSiteNotices(tx, taxonomyNotices(taxonomy.slug), notices, (message) =>
        logger.warn(message),
      );
    });
  }
  for (const source of await siteNoticeSources(session)) {
    const slug = source.startsWith(TAXONOMY_NOTICES) ? source.slice(TAXONOMY_NOTICES.length) : null;
    if (slug !== null && !state.taxonomies.has(slug)) await recordSiteNotices(session, source, []);
  }

  /**
   * The dry run of a URL pattern change (ADR 0016); `undefined` when the
   * pattern does not change. Entries with a hand-written slug that would
   * collide refuse the change.
   */
  async function routingChange(
    previous: Collection | undefined,
    next: Collection,
  ): Promise<RoutesPreview | undefined> {
    const patternChanged =
      previous !== undefined && routePatternOf(previous) !== routePatternOf(next);
    const archiveChanged =
      archivePathOf(next) !== (previous === undefined ? null : archivePathOf(previous));
    if (!patternChanged && !archiveChanged) return undefined;
    const preview = await routes.preview(session, next);
    if (preview.conflicts.length > 0) {
      throw new ConflictError(
        `The new URLs of collection "${next.slug}" collide with existing URLs: ${preview.conflicts.join("; ")}`,
      );
    }
    return preview;
  }

  /** The dry run of a taxonomy change; `null` when nothing changes (ADR 0013). */
  async function taxonomyPreview(
    previous: Taxonomy | undefined,
    next: Taxonomy | undefined,
  ): Promise<TaxonomyPreview | null> {
    if (
      next !== undefined &&
      previous !== undefined &&
      definitionHash(next) === definitionHash(previous)
    ) {
      return null;
    }
    const slug = (next ?? previous)?.slug ?? "";
    const counts =
      previous === undefined ? { terms: 0, withParent: 0 } : await countTerms(session, slug);
    const flattening = previous?.hierarchical === true && next !== undefined && !next.hierarchical;
    const preview: TaxonomyPreview = {
      termsLosingParent: flattening ? counts.withParent : 0,
      termsDeleted: next === undefined ? counts.terms : 0,
      destructive: false,
    };
    preview.destructive = preview.termsLosingParent > 0 || preview.termsDeleted > 0;
    return preview;
  }

  /** Writes a taxonomy definition; flattens or deletes terms after a dry run (ADR 0013). */
  async function changeTaxonomy(
    previous: Taxonomy | undefined,
    next: Taxonomy | undefined,
    source: DefinitionSource,
    confirm: boolean,
    owner?: string,
  ): Promise<TaxonomyChangeResult> {
    const slug = (next ?? previous)?.slug ?? "";
    const preview = await taxonomyPreview(previous, next);
    if (preview === null) return { status: "unchanged" };
    const flattening = previous?.hierarchical === true && next !== undefined && !next.hierarchical;
    // Term pages appear or go with `routing` (ADR 0027); a path held by
    // something else refuses the change before anything is written.
    if (source !== "code" && next !== undefined && reservedTaxonomy(next)) {
      throw ValidationError.at(
        ["routing"],
        `Term pages would be under /${slug}, a reserved prefix: use another slug or routing: false`,
      );
    }
    const routingChanged = next !== undefined && previous?.routing !== next.routing;
    if (routingChanged) {
      const conflicts = await termRouteConflicts(session, next, (s) => state.collections.get(s));
      if (conflicts.length > 0) {
        throw new ConflictError(
          `The term pages of taxonomy "${slug}" collide with existing URLs: ${conflicts.join("; ")}`,
        );
      }
    }
    if (preview.destructive && !confirm) return { status: "needsConfirmation", preview };
    await transaction(database, async (tx) => {
      if (next === undefined) {
        // Term routes go with their terms (ON DELETE CASCADE).
        await deleteTaxonomyTerms(tx, slug);
        await deleteTaxonomyDefinition(tx, slug);
        await recordSiteNotices(tx, taxonomyNotices(slug), []);
        return;
      }
      if (flattening) await flattenTerms(tx, slug);
      await writeTaxonomyDefinition(tx, slug, next, definitionHash(next), source, owner ?? null);
      if (routingChanged) {
        const notices = await reconcileTermRoutes(tx, next, (s) => state.collections.get(s));
        await recordSiteNotices(tx, taxonomyNotices(slug), notices);
      }
    });
    return { status: "applied", preview };
  }

  function runtimeOnly<T extends { source: DefinitionSource }>(
    map: Map<string, T>,
    kind: DefinitionKind,
    slug: string,
  ): T {
    const registered = map.get(slug);
    if (registered === undefined) throw new NotFoundError(`Unknown ${kind}: "${slug}"`);
    if (registered.source === "code") {
      throw new ConflictError(`The ${kind} "${slug}" is defined in code; change it there`);
    }
    if (registered.source === "plugin") {
      throw new ConflictError(
        `The ${kind} "${slug}" belongs to the plugin "${claims.get(claimKey(kind, slug)) ?? ""}": it changes with the plugin`,
      );
    }
    return registered;
  }

  /** A `ConflictError` when a plugin holds the slug (ADR 0044). */
  function checkUnclaimed(kind: DefinitionKind, slug: string): void {
    const holder = claims.get(claimKey(kind, slug));
    if (holder !== undefined) {
      throw new ConflictError(
        `The ${kind} "${slug}" belongs to the plugin "${holder}", even while it is inactive or uninstalled keeping its content: use another slug`,
        [],
        { reason: "plugin_slug", plugin: holder },
      );
    }
  }

  function checkNew(map: Map<string, unknown>, kind: DefinitionKind, slug: string): void {
    checkUnclaimed(kind, slug);
    if (map.has(slug) || detached.some((d) => d.kind === kind && d.slug === slug)) {
      throw new ConflictError(`The ${kind} "${slug}" already exists`);
    }
  }

  function checkSameSlug(slug: string, next: { slug: string }): void {
    if (next.slug !== slug) throw ValidationError.at(["slug"], "The slug cannot change");
  }

  function lookup<T>(map: Map<string, T>, kind: DefinitionKind) {
    return {
      get: (slug: string) => map.get(slug),
      require(slug: string): T {
        const registered = map.get(slug);
        if (registered === undefined) throw new NotFoundError(`Unknown ${kind}: "${slug}"`);
        return registered;
      },
      list: () => [...map.values()],
    };
  }

  async function changeCollection(
    slug: string,
    previous: Collection | undefined,
    next: Collection | undefined,
    change: ChangeOptions,
  ): Promise<CollectionChangeResult> {
    const registered = next === undefined ? undefined : registerCollection(next, "runtime");
    checkReferences(
      { ...state, collections: withEntry(state.collections, slug, registered) },
      unavailable(),
      servedCollection,
    );
    const plan = planMigration(
      { kind: "collection", previous, next },
      { renames: change.renames, optionChanges: change.optionChanges },
    );
    if (plan.steps.length === 0 && plan.previousHash === plan.nextHash) {
      const planHash = planHashOf({ unchanged: plan.previousHash });
      if (staleExpectation(change, planHash)) {
        return { status: "planChanged", preview: await previewMigration(database, plan), planHash };
      }
      return { status: "unchanged", planHash };
    }
    const routing = next === undefined ? undefined : await routingChange(previous, next);
    const preview = await previewMigration(database, plan);
    const notices = await collectionNotices(previous, next, change.renames ?? []);
    const extra = {
      ...(routing !== undefined && { routes: routing }),
      ...(notices !== undefined && { notices }),
    };
    const planHash = planHashOf({ preview, ...extra });
    if (staleExpectation(change, planHash)) {
      return { status: "planChanged", preview, planHash, ...extra };
    }
    if (!preview.applicable) return { status: "notApplicable", preview, planHash, ...extra };
    if (change.dryRun === true) return { status: "planned", preview, planHash, ...extra };
    if (routing !== undefined && routing.changed > 0 && change.confirm !== true) {
      return { status: "needsConfirmation", preview, planHash, ...extra };
    }
    const result = await applyMigration(database, plan, {
      source: "runtime",
      confirm: change.confirm,
      ...(change.actor.type === "user" && { appliedBy: change.actor.id }),
      snapshotDirectory: options.snapshotDirectory,
    });
    if (result.status === "applied") {
      state.collections = withEntry(state.collections, slug, registered);
      if (routing !== undefined && next !== undefined) {
        await transaction(database, (tx) => routes.rebuild(tx, next));
      }
    }
    return { ...result, planHash, ...extra };
  }

  /** Published entries without a value in fields made required, and hidden term assignments. */
  async function collectionNotices(
    previous: Collection | undefined,
    next: Collection | undefined,
    renames: readonly FieldRename[],
  ): Promise<CollectionNotices | undefined> {
    if (previous === undefined || next === undefined) return undefined;
    const tables = describeCollection(previous);
    const requiredWithoutValue: CollectionNotices["requiredWithoutValue"] = [];
    for (const field of next.fields) {
      if (!field.required) continue;
      const from = renames.find((rename) => rename.to === field.name)?.from ?? field.name;
      const before = previous.fields.find((f) => f.name === from);
      if (before === undefined || before.required) continue;
      const entries = await countPublishedWithout(session, tables, from);
      if (entries > 0) requiredWithoutValue.push({ field: field.name, entries });
    }
    const hiddenAssignments: CollectionNotices["hiddenAssignments"] = [];
    for (const taxonomy of previous.supports.taxonomies) {
      if (next.supports.taxonomies.includes(taxonomy)) continue;
      const assignments = await countTermAssignments(session, previous.slug, taxonomy);
      if (assignments > 0) hiddenAssignments.push({ taxonomy, assignments });
    }
    if (requiredWithoutValue.length === 0 && hiddenAssignments.length === 0) return undefined;
    return { requiredWithoutValue, hiddenAssignments };
  }

  async function changeSingleton(
    slug: string,
    previous: Singleton | undefined,
    next: Singleton | undefined,
    change: ChangeOptions,
  ): Promise<SingletonChangeResult> {
    const registered = next === undefined ? undefined : registerSingleton(next, "runtime");
    checkReferences(
      { ...state, singletons: withEntry(state.singletons, slug, registered) },
      unavailable(),
      servedCollection,
    );
    const plan = planMigration(
      { kind: "singleton", previous, next },
      { renames: change.renames, optionChanges: change.optionChanges },
    );
    const preview = await previewMigration(database, plan);
    const unchanged = plan.steps.length === 0 && plan.previousHash === plan.nextHash;
    const planHash = planHashOf(unchanged ? { unchanged: plan.previousHash } : { preview });
    if (staleExpectation(change, planHash)) return { status: "planChanged", preview, planHash };
    if (unchanged) return { status: "unchanged", planHash };
    if (!preview.applicable) return { status: "notApplicable", preview, planHash };
    if (change.dryRun === true) return { status: "planned", preview, planHash };
    const result = await applyMigration(database, plan, {
      source: "runtime",
      confirm: change.confirm,
      ...(change.actor.type === "user" && { appliedBy: change.actor.id }),
      snapshotDirectory: options.snapshotDirectory,
    });
    if (result.status === "applied")
      state.singletons = withEntry(state.singletons, slug, registered);
    return { ...result, planHash };
  }

  async function changeRuntimeTaxonomy(
    slug: string,
    previous: Taxonomy | undefined,
    next: Taxonomy | undefined,
    change: ChangeOptions,
  ): Promise<RuntimeTaxonomyChangeResult> {
    const registered: RegisteredTaxonomy | undefined =
      next === undefined ? undefined : { taxonomy: next, source: "runtime" };
    checkReferences(
      { ...state, taxonomies: withEntry(state.taxonomies, slug, registered) },
      unavailable(),
      servedCollection,
    );
    const preview = await taxonomyPreview(previous, next);
    const hashes = {
      previous: previous === undefined ? null : definitionHash(previous),
      next: next === undefined ? null : definitionHash(next),
    };
    const planHash = planHashOf(
      preview === null ? { unchanged: hashes.previous } : { hashes, preview },
    );
    const shown = preview ?? { termsLosingParent: 0, termsDeleted: 0, destructive: false };
    if (staleExpectation(change, planHash))
      return { status: "planChanged", preview: shown, planHash };
    if (preview === null) return { status: "unchanged", planHash };
    if (change.dryRun === true) return { status: "planned", preview, planHash };
    const result = await changeTaxonomy(previous, next, "runtime", change.confirm === true);
    if (result.status === "applied") {
      state.taxonomies = withEntry(state.taxonomies, slug, registered);
    }
    return { ...result, planHash };
  }

  /**
   * Serializes schema changes: in this process with a queue, across
   * processes (the CLI, other servers) with a lease in the database. A
   * change waits up to `lockWaitMs` for the lease; an import does not wait.
   */
  let queue: Promise<unknown> = Promise.resolve();
  function withSchemaLock<T>(
    work: (renew: () => Promise<void>) => Promise<T>,
    waitMs = options.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS,
  ): Promise<T> {
    const run = queue.then(async () => {
      const owner = uuidv7();
      const deadline = Date.now() + waitMs;
      for (;;) {
        const holder = await acquireLease(database, SCHEMA_LEASE, owner, LEASE_TTL_MS);
        if (holder === null) break;
        if (Date.now() >= deadline) {
          throw new ConflictError(
            `Another process is changing the schema (an import, held until ${holder.expiresAt.toISOString()} at the latest); try again later`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const renew = async () => {
        await acquireLease(database, SCHEMA_LEASE, owner, LEASE_TTL_MS);
      };
      try {
        return await work(renew);
      } finally {
        await releaseLease(database, SCHEMA_LEASE, owner);
      }
    });
    queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Once a change of collections is done, their search labels follow in the
   * background (`searchLabelsInBackground`); a failure is logged, and the
   * next boot or change picks up where the run stopped.
   */
  let background: Promise<void> = Promise.resolve();
  function labelLater<T>(change: Promise<T>): Promise<T> {
    if (options.searchLabelsInBackground !== true) return change;
    return change.then((result) => {
      const run = registry.updateSearchLabels().then(
        () => undefined,
        (error: unknown) => {
          logger.warn(
            `Search labels were not updated: ${error instanceof Error ? error.message : String(error)}`,
          );
        },
      );
      background = Promise.all([background, run]).then(() => undefined);
      return result;
    });
  }

  /** A `renamedFrom` confirms its own rename; other destructive steps still need `confirm`. */
  const onlyDeclaredRenames = (plan: MigrationPlan, renames: readonly FieldRename[]) =>
    renames.length > 0 &&
    plan.steps.every(
      (step) =>
        isDestructiveStep(step) === false ||
        step.op === "renameColumn" ||
        step.op === "renameTable",
    );

  interface PlannedChange {
    item: ImportItem;
    apply: () => Promise<void>;
  }

  async function importDefinitions(
    set: DefinitionSet,
    change: ImportDefinitionsOptions,
  ): Promise<ImportResult> {
    const wanted = {
      taxonomy: set.taxonomies.map((input, i) =>
        parseDefinition(TaxonomySchema, input, ["taxonomies", i]),
      ),
      singleton: set.singletons.map((input, i) =>
        parseDefinition(SingletonSchema, input, ["singletons", i]),
      ),
      collection: set.collections.map((input, i) =>
        parseDefinition(CollectionSchema, input, ["collections", i]),
      ),
    };
    const plural = { taxonomy: "taxonomies", singleton: "singletons", collection: "collections" };
    const issues: ValidationIssue[] = [];
    for (const kind of ["taxonomy", "singleton", "collection"] as const) {
      const seen = new Set<string>();
      wanted[kind].forEach((definition, i) => {
        if (seen.has(definition.slug)) {
          issues.push({
            path: [plural[kind], i, "slug"],
            message: `The ${kind} "${definition.slug}" appears twice`,
          });
        }
        seen.add(definition.slug);
      });
    }
    if (issues.length > 0) throw new ValidationError(issues);

    return withSchemaLock(async (renew) => {
      const result = await planAndApply(renew);
      await change.whileLocked?.(result);
      return result;
    });

    async function planAndApply(renew: () => Promise<void>): Promise<ImportResult> {
      const current = {
        taxonomy: state.taxonomies,
        singleton: state.singletons,
        collection: state.collections,
      };
      for (const kind of ["taxonomy", "singleton", "collection"] as const) {
        for (const definition of wanted[kind]) {
          checkUnclaimed(kind, definition.slug);
          const registered = current[kind].get(definition.slug);
          const detachedCode = detached.some((d) => d.kind === kind && d.slug === definition.slug);
          if (registered?.source === "code" || detachedCode) {
            throw new ConflictError(
              `The ${kind} "${definition.slug}" is defined in code (cms.config.ts) and in the config files; remove one of them`,
            );
          }
        }
      }

      // The registry as it will be after the import: references are checked
      // against it once, so circular references import in one go.
      const final: State = {
        taxonomies: new Map(state.taxonomies),
        singletons: new Map(state.singletons),
        collections: new Map(state.collections),
      };
      const removed = {
        taxonomy: [] as Taxonomy[],
        singleton: [] as Singleton[],
        collection: [] as Collection[],
      };
      const kept: ImportItem[] = [];
      const missing = <T extends { source: DefinitionSource }>(
        map: Map<string, T>,
        kind: DefinitionKind,
        definitionOf: (registered: T) => { slug: string },
      ) =>
        [...map.values()]
          .filter(
            (registered) =>
              registered.source === "runtime" &&
              !wanted[kind].some((d) => d.slug === definitionOf(registered).slug),
          )
          .map(definitionOf);
      for (const taxonomy of missing(
        state.taxonomies,
        "taxonomy",
        (r) => r.taxonomy,
      ) as Taxonomy[]) {
        if (change.prune === true) {
          removed.taxonomy.push(taxonomy);
          final.taxonomies.delete(taxonomy.slug);
        } else kept.push(keptItem("taxonomy", taxonomy.slug));
      }
      for (const singleton of missing(
        state.singletons,
        "singleton",
        (r) => r.singleton,
      ) as Singleton[]) {
        if (change.prune === true) {
          removed.singleton.push(singleton);
          final.singletons.delete(singleton.slug);
        } else kept.push(keptItem("singleton", singleton.slug));
      }
      for (const collection of missing(
        state.collections,
        "collection",
        (r) => r.collection,
      ) as Collection[]) {
        if (change.prune === true) {
          removed.collection.push(collection);
          final.collections.delete(collection.slug);
        } else kept.push(keptItem("collection", collection.slug));
      }
      for (const taxonomy of wanted.taxonomy) {
        final.taxonomies.set(taxonomy.slug, { taxonomy, source: "runtime" });
      }
      for (const singleton of wanted.singleton) {
        final.singletons.set(singleton.slug, registerSingleton(singleton, "runtime"));
      }
      for (const collection of wanted.collection) {
        final.collections.set(collection.slug, registerCollection(collection, "runtime"));
      }
      checkReferences(final, unavailable(), servedCollection);

      // Plan every change before applying any. Upserts go taxonomies,
      // singletons, collections; removals the other way round.
      const planned: PlannedChange[] = [];
      const upserts = [
        ...wanted.taxonomy.map((next) => ({ kind: "taxonomy" as const, next })),
        ...wanted.singleton.map((next) => ({ kind: "singleton" as const, next })),
        ...wanted.collection.map((next) => ({ kind: "collection" as const, next })),
      ];
      for (const { kind, next } of upserts) {
        if (kind === "taxonomy") {
          planned.push(
            await planTaxonomy(state.taxonomies.get(next.slug)?.taxonomy, next as Taxonomy),
          );
        } else if (kind === "singleton") {
          planned.push(
            await planTable(
              "singleton",
              state.singletons.get(next.slug)?.singleton,
              next as Singleton,
              change,
            ),
          );
        } else {
          planned.push(
            await planTable(
              "collection",
              state.collections.get(next.slug)?.collection,
              next as Collection,
              change,
            ),
          );
        }
      }
      for (const previous of removed.collection) {
        planned.push(await planTable("collection", previous, undefined, change));
      }
      for (const previous of removed.singleton) {
        planned.push(await planTable("singleton", previous, undefined, change));
      }
      for (const previous of removed.taxonomy)
        planned.push(await planTaxonomy(previous, undefined));

      const items = [...planned.map((p) => p.item), ...kept];
      if (change.decide !== undefined && !(await change.decide(items))) {
        return { status: "planned", items };
      }
      if (items.some((item) => item.problems.length > 0)) return { status: "notApplicable", items };
      const changes = planned.filter((p) => p.item.action !== "unchanged");
      if (changes.length === 0) return { status: "unchanged", items };
      if (change.dryRun === true) return { status: "planned", items };
      if (changes.some((p) => p.item.destructive) && change.confirm !== true) {
        return { status: "needsConfirmation", items };
      }

      const snapshot = await snapshotDatabase(database, {
        directory: options.snapshotDirectory,
        label: "import",
      });
      const applied: { kind: DefinitionKind; slug: string }[] = [];
      try {
        for (const planned of changes) {
          await renew();
          await planned.apply();
          applied.push({ kind: planned.item.kind, slug: planned.item.slug });
        }
      } catch (error) {
        throw new ImportFailedError(applied, snapshot, error);
      }
      return { status: "applied", items, snapshot };

      function keptItem(kind: DefinitionKind, slug: string): ImportItem {
        return { kind, slug, action: "keep", destructive: false, problems: [] };
      }
    }
  }

  async function planTaxonomy(
    previous: Taxonomy | undefined,
    next: Taxonomy | undefined,
    origin: Origin = RUNTIME,
  ): Promise<PlannedChange> {
    const slug = (next ?? previous)?.slug ?? "";
    const preview = await taxonomyPreview(previous, next);
    const action: ImportAction =
      preview === null
        ? "unchanged"
        : previous === undefined
          ? "create"
          : next === undefined
            ? "remove"
            : "update";
    return {
      item: {
        kind: "taxonomy",
        slug,
        action,
        destructive: preview?.destructive ?? false,
        problems: [],
        ...(preview !== null && { taxonomy: preview }),
      },
      async apply() {
        const result = await changeTaxonomy(previous, next, origin.source, true, origin.owner);
        if (result.status === "applied") {
          state.taxonomies = withEntry(
            state.taxonomies,
            slug,
            next === undefined
              ? undefined
              : { taxonomy: next, source: origin.source, ...ownerOf(origin) },
          );
        }
      },
    };
  }

  async function planTable<K extends "collection" | "singleton">(
    kind: K,
    previous: (K extends "collection" ? Collection : Singleton) | undefined,
    next: (K extends "collection" ? Collection : Singleton) | undefined,
    change: Pick<ImportDefinitionsOptions, "actor">,
    origin: Origin = RUNTIME,
  ): Promise<PlannedChange> {
    const slug = (next ?? previous)?.slug ?? "";
    const problems: string[] = [];
    let renames: FieldRename[] = [];
    if (previous !== undefined && next !== undefined) {
      const fromFiles = renamesFromCode(previous.fields, next.fields);
      problems.push(...fromFiles.conflicts.map((c) => `renamedFrom: ${c}`));
      renames = fromFiles.renames;
    }
    const plan =
      kind === "collection"
        ? planMigration(
            {
              kind: "collection",
              previous: previous as Collection | undefined,
              next: next as Collection | undefined,
            },
            { renames },
          )
        : planMigration(
            {
              kind: "singleton",
              previous: previous as Singleton | undefined,
              next: next as Singleton | undefined,
            },
            { renames },
          );
    const unchanged = plan.steps.length === 0 && plan.previousHash === plan.nextHash;
    const action: ImportAction = unchanged
      ? "unchanged"
      : previous === undefined
        ? "create"
        : next === undefined
          ? "remove"
          : "update";
    const migration = unchanged ? undefined : await previewMigration(database, plan);
    if (migration !== undefined && !migration.applicable) problems.push(...migration.problems);
    if (origin.source === "plugin") {
      for (const step of plan.steps) {
        const refusal = refusedPluginStep(step);
        if (refusal !== null && !problems.includes(refusal)) problems.push(refusal);
      }
    }
    let destructive = migration?.destructive === true && !onlyDeclaredRenames(plan, renames);
    let routing: RoutesPreview | undefined;
    if (kind === "collection" && previous !== undefined && next !== undefined) {
      routing = await routingChange(previous as Collection, next as Collection);
      if (routing !== undefined && routing.changed > 0) destructive = true;
    }
    return {
      item: {
        kind,
        slug,
        action,
        destructive,
        problems,
        ...(migration !== undefined && { migration }),
        ...(routing !== undefined && { routes: routing }),
      },
      async apply() {
        const result = await applyMigration(database, plan, {
          source: origin.source,
          ...ownerOf(origin),
          confirm: true,
          ...(change.actor.type === "user" && { appliedBy: change.actor.id }),
          snapshotDirectory: options.snapshotDirectory,
        });
        const failure = migrationFailure(kind, slug, result);
        if (failure !== null) throw failure;
        if (kind === "collection") {
          const collection = next as Collection | undefined;
          state.collections = withEntry(
            state.collections,
            slug,
            collection === undefined
              ? undefined
              : registerCollection(collection, origin.source, origin.owner),
          );
          // A new collection gets its archive; a changed one, its new paths.
          if (collection !== undefined && (routing !== undefined || previous === undefined)) {
            await transaction(database, (tx) => routes.rebuild(tx, collection));
          }
        } else {
          const singleton = next as Singleton | undefined;
          state.singletons = withEntry(
            state.singletons,
            slug,
            singleton === undefined
              ? undefined
              : registerSingleton(singleton, origin.source, origin.owner),
          );
        }
      },
    };
  }

  // --- Plugins' content types (ADR 0044) -------------------------------------

  function parsedSet(set: PluginDefinitionSet) {
    return {
      taxonomy: set.taxonomies.map((input, i) =>
        parseDefinition(TaxonomySchema, input, ["taxonomies", i]),
      ),
      singleton: set.singletons.map((input, i) =>
        parseDefinition(SingletonSchema, input, ["singletons", i]),
      ),
      collection: set.collections.map((input, i) =>
        parseDefinition(CollectionSchema, input, ["collections", i]),
      ),
    };
  }

  function ownedBy(owner: string) {
    return {
      taxonomy: [...state.taxonomies.values()]
        .filter((r) => r.owner === owner)
        .map((r) => r.taxonomy),
      singleton: [...state.singletons.values()]
        .filter((r) => r.owner === owner)
        .map((r) => r.singleton),
      collection: [...state.collections.values()]
        .filter((r) => r.owner === owner)
        .map((r) => r.collection),
    };
  }

  async function planPlugin(
    owner: string,
    set: PluginDefinitionSet,
    phase: PluginDefinitionsPhase,
  ): Promise<PlannedChange[]> {
    const wanted = parsedSet(set);
    const current = ownedBy(owner);
    for (const kind of ["taxonomy", "singleton", "collection"] as const) {
      for (const definition of wanted[kind]) {
        const holder = claims.get(claimKey(kind, definition.slug));
        if (holder !== owner) {
          throw new ConflictError(
            holder === undefined
              ? `The plugin "${owner}" has not claimed the ${kind} "${definition.slug}": install it first`
              : `The ${kind} "${definition.slug}" belongs to the plugin "${holder}"`,
          );
        }
      }
    }
    // What each definition becomes in this phase: `expand` only adds.
    const target = {
      taxonomy: wanted.taxonomy.filter(
        (next) => phase === "contract" || !current.taxonomy.some((t) => t.slug === next.slug),
      ),
      singleton: wanted.singleton.map((next) => {
        const previous = current.singleton.find((s) => s.slug === next.slug);
        return phase === "expand" && previous !== undefined
          ? expandSingleton(previous, next)
          : next;
      }),
      collection: wanted.collection.map((next) => {
        const previous = current.collection.find((c) => c.slug === next.slug);
        return phase === "expand" && previous !== undefined
          ? expandCollection(previous, next)
          : next;
      }),
    };
    const removed = {
      taxonomy:
        phase === "expand"
          ? []
          : current.taxonomy.filter((t) => !wanted.taxonomy.some((w) => w.slug === t.slug)),
      singleton:
        phase === "expand"
          ? []
          : current.singleton.filter((t) => !wanted.singleton.some((w) => w.slug === t.slug)),
      collection:
        phase === "expand"
          ? []
          : current.collection.filter((t) => !wanted.collection.some((w) => w.slug === t.slug)),
    };
    const origin: Origin = { source: "plugin", owner };
    const final: State = {
      taxonomies: new Map(state.taxonomies),
      singletons: new Map(state.singletons),
      collections: new Map(state.collections),
    };
    for (const t of removed.taxonomy) final.taxonomies.delete(t.slug);
    for (const s of removed.singleton) final.singletons.delete(s.slug);
    for (const c of removed.collection) final.collections.delete(c.slug);
    for (const taxonomy of target.taxonomy) {
      final.taxonomies.set(taxonomy.slug, { taxonomy, source: "plugin", owner });
    }
    for (const singleton of target.singleton) {
      final.singletons.set(singleton.slug, registerSingleton(singleton, "plugin", owner));
    }
    for (const collection of target.collection) {
      final.collections.set(collection.slug, registerCollection(collection, "plugin", owner));
    }
    checkReferences(final, unavailable(), servedCollection);
    const actor = { actor: SYSTEM_ACTOR };
    const planned: PlannedChange[] = [];
    for (const next of target.taxonomy) {
      planned.push(await planTaxonomy(state.taxonomies.get(next.slug)?.taxonomy, next, origin));
    }
    for (const next of target.singleton) {
      planned.push(
        await planTable(
          "singleton",
          state.singletons.get(next.slug)?.singleton,
          next,
          actor,
          origin,
        ),
      );
    }
    for (const next of target.collection) {
      planned.push(
        await planTable(
          "collection",
          state.collections.get(next.slug)?.collection,
          next,
          actor,
          origin,
        ),
      );
    }
    for (const previous of removed.collection) {
      planned.push(await planTable("collection", previous, undefined, actor, origin));
    }
    for (const previous of removed.singleton) {
      planned.push(await planTable("singleton", previous, undefined, actor, origin));
    }
    for (const previous of removed.taxonomy)
      planned.push(await planTaxonomy(previous, undefined, origin));
    return planned;
  }

  const pluginDefinitions: PluginDefinitionsRegistry = {
    async claim(owner, set) {
      const wanted = parsedSet(set);
      await withSchemaLock(async () => {
        for (const kind of ["taxonomy", "singleton", "collection"] as const) {
          for (const definition of wanted[kind]) {
            checkClaimable(owner, kind, definition.slug);
          }
        }
        // Its definitions kept from an uninstall are its own again.
        const own = detached.filter((d) => d.owner === owner);
        if (own.length > 0) {
          for (const item of own) {
            const [row] = (await listDefinitions(session, item.kind)).filter(
              (r) => r.slug === item.slug,
            );
            if (row === undefined) continue;
            const path = [`${item.kind}:${item.slug}`];
            if (item.kind === "taxonomy") {
              const taxonomy = parseDefinition(TaxonomySchema, row.definition, path);
              state.taxonomies = withEntry(state.taxonomies, item.slug, {
                taxonomy,
                source: "plugin",
                owner,
              });
            } else if (item.kind === "singleton") {
              const singleton = parseDefinition(SingletonSchema, row.definition, path);
              state.singletons = withEntry(
                state.singletons,
                item.slug,
                registerSingleton(singleton, "plugin", owner),
              );
            } else {
              const collection = parseDefinition(CollectionSchema, row.definition, path);
              state.collections = withEntry(
                state.collections,
                item.slug,
                registerCollection(collection, "plugin", owner),
              );
              await transaction(database, (tx) => routes.rebuild(tx, collection));
            }
            detached.splice(detached.indexOf(item), 1);
          }
          for (const { taxonomy } of [...state.taxonomies.values()].filter(
            (t) => t.owner === owner,
          )) {
            await transaction(database, async (tx) => {
              const notices = await reconcileTermRoutes(tx, taxonomy, (slug) =>
                state.collections.get(slug),
              );
              await recordSiteNotices(tx, taxonomyNotices(taxonomy.slug), notices);
            });
          }
        }
        for (const kind of ["taxonomy", "singleton", "collection"] as const) {
          for (const definition of wanted[kind]) claims.set(claimKey(kind, definition.slug), owner);
        }
      });
    },
    async detach(owner) {
      await withSchemaLock(async () => {
        for (const kind of ["collection", "singleton", "taxonomy"] as const) {
          const map =
            kind === "collection"
              ? state.collections
              : kind === "singleton"
                ? state.singletons
                : state.taxonomies;
          for (const [slug, registered] of map) {
            if (registered.owner !== owner) continue;
            detached.push({ kind, slug, owner });
            if (kind === "collection") {
              state.collections = withEntry(state.collections, slug, undefined);
              await routes.drop(session, slug);
            } else if (kind === "singleton") {
              state.singletons = withEntry(state.singletons, slug, undefined);
            } else {
              state.taxonomies = withEntry(state.taxonomies, slug, undefined);
              await deleteTermRoutes(session, slug);
            }
          }
        }
        // Slugs it declared but never created are free again; what it created stays its own.
        for (const [key, holder] of [...claims]) {
          if (holder !== owner) continue;
          const [kind, slug] = key.split(/:(.*)/s) as [DefinitionKind, string];
          if (!detached.some((d) => d.kind === kind && d.slug === slug && d.owner === owner)) {
            claims.delete(key);
          }
        }
        running.delete(owner);
        servedRevision += 1;
      });
    },
    checkRunnable(owner) {
      if (running.has(owner)) return;
      checkIndex(
        state,
        (registered) =>
          registered.owner === undefined ||
          registered.owner === owner ||
          running.has(registered.owner),
      );
    },
    setRunning(owner, isRunning) {
      if (running.has(owner) === isRunning) return;
      if (isRunning) pluginDefinitions.checkRunnable(owner);
      if (isRunning) running.add(owner);
      else running.delete(owner);
      servedRevision += 1;
    },
    owned(owner) {
      const result: { kind: DefinitionKind; slug: string; detached: boolean }[] = [];
      for (const [kind, map] of [
        ["collection", state.collections],
        ["singleton", state.singletons],
        ["taxonomy", state.taxonomies],
      ] as const) {
        for (const [slug, registered] of map) {
          if (registered.owner === owner) result.push({ kind, slug, detached: false });
        }
      }
      for (const item of detached) {
        if (item.owner === owner) result.push({ kind: item.kind, slug: item.slug, detached: true });
      }
      return result;
    },
    current(owner) {
      const owned = ownedBy(owner);
      return {
        collections: owned.collection,
        taxonomies: owned.taxonomy,
        singletons: owned.singleton,
      };
    },
    async plan(owner, set, phase) {
      return withSchemaLock(async () =>
        (await planPlugin(owner, set, phase)).map((planned) => planned.item),
      );
    },
    async apply(owner, set, phase, change) {
      return labelLater(
        withSchemaLock(async (renew) => {
          const planned = await planPlugin(owner, set, phase);
          const items = planned.map((p) => p.item);
          const problems = items.flatMap((item) =>
            item.problems.map((p) => `${item.kind} "${item.slug}": ${p}`),
          );
          if (problems.length > 0) {
            throw new ConflictError(
              `The content types of "${owner}" cannot change: ${problems.join("; ")}`,
            );
          }
          const changes = planned.filter((p) => p.item.action !== "unchanged");
          if (changes.some((p) => p.item.destructive) && !change.confirm) {
            throw new MigrationError(
              `The content types of "${owner}" remove or rewrite data and need confirmation`,
              "migration_needs_confirmation",
              { status: "needsConfirmation", items },
            );
          }
          for (const p of changes) {
            await renew();
            await p.apply();
          }
          return items;
        }),
      );
    },
  };

  /** Whether `owner` may claim a slug: free, or already its own. */
  function checkClaimable(owner: string, kind: DefinitionKind, slug: string): void {
    const holder = claims.get(claimKey(kind, slug));
    if (holder !== undefined && holder !== owner) {
      throw new ConflictError(`The ${kind} "${slug}" belongs to the plugin "${holder}"`, [], {
        reason: "plugin_slug",
        plugin: holder,
      });
    }
    const map =
      kind === "collection"
        ? state.collections
        : kind === "singleton"
          ? state.singletons
          : state.taxonomies;
    const registered = map.get(slug);
    if (registered !== undefined && registered.owner !== owner) {
      throw new ConflictError(
        `The ${kind} "${slug}" already exists, ${registered.source === "code" ? "in cms.config.ts" : "created in the admin"}: the plugin cannot declare it`,
        [],
        { reason: "slug_taken" },
      );
    }
    if (detached.some((d) => d.kind === kind && d.slug === slug && d.owner !== owner)) {
      throw new ConflictError(
        `The ${kind} "${slug}" is kept from ${"a definition no longer in cms.config.ts"}: the plugin cannot declare it`,
        [],
        { reason: "slug_taken" },
      );
    }
  }

  // Every change replaces a map of `state` (copy on write), so a new map is a new revision.
  let seen: readonly unknown[] = [];
  let revision = 0;
  const currentRevision = () => {
    const maps = [state.collections, state.singletons, state.taxonomies, servedRevision];
    if (maps.some((map, i) => map !== seen[i])) {
      seen = maps;
      revision += 1;
    }
    return revision;
  };

  const registry: SchemaRegistry = {
    revision: currentRevision,
    collections: {
      get: (slug) => state.collections.get(slug),
      require(slug) {
        return lookup(state.collections, "collection").require(slug);
      },
      list: () => [...state.collections.values()],
      async create(input, change) {
        requireManage(change.actor);
        const next = parseDefinition(CollectionSchema, input, []);
        return labelLater(
          withSchemaLock(() => {
            checkNew(state.collections, "collection", next.slug);
            return changeCollection(next.slug, undefined, next, change);
          }),
        );
      },
      async update(slug, input, change) {
        requireManage(change.actor);
        const next = parseDefinition(CollectionSchema, input, []);
        checkSameSlug(slug, next);
        return labelLater(
          withSchemaLock(() => {
            const current = runtimeOnly(state.collections, "collection", slug);
            return changeCollection(slug, current.collection, next, change);
          }),
        );
      },
      async remove(slug, change) {
        requireManage(change.actor);
        return withSchemaLock(() => {
          const current = runtimeOnly(state.collections, "collection", slug);
          checkNoDependents(
            { ...state, collections: withEntry(state.collections, slug, undefined) },
            "collection",
            slug,
          );
          return changeCollection(slug, current.collection, undefined, change);
        });
      },
    },
    singletons: {
      get: (slug) => state.singletons.get(slug),
      require(slug) {
        return lookup(state.singletons, "singleton").require(slug);
      },
      list: () => [...state.singletons.values()],
      async create(input, change) {
        requireManage(change.actor);
        const next = parseDefinition(SingletonSchema, input, []);
        return withSchemaLock(() => {
          checkNew(state.singletons, "singleton", next.slug);
          return changeSingleton(next.slug, undefined, next, change);
        });
      },
      async update(slug, input, change) {
        requireManage(change.actor);
        const next = parseDefinition(SingletonSchema, input, []);
        checkSameSlug(slug, next);
        return withSchemaLock(() => {
          const current = runtimeOnly(state.singletons, "singleton", slug);
          return changeSingleton(slug, current.singleton, next, change);
        });
      },
      async remove(slug, change) {
        requireManage(change.actor);
        return withSchemaLock(() => {
          const current = runtimeOnly(state.singletons, "singleton", slug);
          return changeSingleton(slug, current.singleton, undefined, change);
        });
      },
    },
    taxonomies: {
      get: (slug) => state.taxonomies.get(slug),
      require(slug) {
        return lookup(state.taxonomies, "taxonomy").require(slug);
      },
      list: () => [...state.taxonomies.values()],
      async create(input, change) {
        requireManage(change.actor);
        const next = parseDefinition(TaxonomySchema, input, []);
        return withSchemaLock(() => {
          checkNew(state.taxonomies, "taxonomy", next.slug);
          return changeRuntimeTaxonomy(next.slug, undefined, next, change);
        });
      },
      async update(slug, input, change) {
        requireManage(change.actor);
        const next = parseDefinition(TaxonomySchema, input, []);
        checkSameSlug(slug, next);
        return withSchemaLock(() => {
          const current = runtimeOnly(state.taxonomies, "taxonomy", slug);
          return changeRuntimeTaxonomy(slug, current.taxonomy, next, change);
        });
      },
      async remove(slug, change) {
        requireManage(change.actor);
        return withSchemaLock(() => {
          const current = runtimeOnly(state.taxonomies, "taxonomy", slug);
          checkNoDependents(
            { ...state, taxonomies: withEntry(state.taxonomies, slug, undefined) },
            "taxonomy",
            slug,
          );
          return changeRuntimeTaxonomy(slug, current.taxonomy, undefined, change);
        });
      },
    },
    detached: () => [...detached],
    indexCollection() {
      for (const registered of state.collections.values()) {
        if (registered.collection.index === true && servedCollection(registered)) {
          return registered.collection.slug;
        }
      }
      return null;
    },
    canBeFrontPage(slug) {
      const registered = state.collections.get(slug);
      return (
        registered !== undefined &&
        registered.collection.frontPage === true &&
        servedCollection(registered)
      );
    },
    patternSettingOf(key) {
      for (const registered of state.collections.values()) {
        const { routing } = registered.collection;
        if (
          registered.owner !== undefined &&
          routing !== undefined &&
          routing !== false &&
          routing.setting !== undefined &&
          pluginSettingKey(registered.owner, routing.setting) === key
        ) {
          return registered.collection.slug;
        }
      }
      return null;
    },
    templatesOf(slug) {
      return state.collections.get(slug)?.collection.templates ?? "single";
    },
    isServed(kind, slug) {
      const map =
        kind === "collection"
          ? state.collections
          : kind === "singleton"
            ? state.singletons
            : state.taxonomies;
      const registered = map.get(slug);
      if (registered === undefined) return false;
      return registered.owner === undefined || running.has(registered.owner);
    },
    plugins: pluginDefinitions,
    async importDefinitions(set, change) {
      requireManage(change.actor);
      return labelLater(importDefinitions(set, change));
    },
    settled: () => background,
    async indexContentMedia(options = {}) {
      return withSchemaLock((renew) =>
        indexContentMedia({
          database,
          logger,
          content: options.content ?? baseContent,
          batchSize: options.batchSize,
          afterBatch: async () => {
            await renew();
            await options.afterBatch?.();
          },
        }),
      );
    },
    async updateSearchLabels(options = {}) {
      return withSchemaLock(async (renew) => {
        const done: { collection: string; entries: number }[] = [];
        for (const registered of state.collections.values()) {
          const entries = await updateSearchLabels({
            database,
            collection: registered.collection,
            repository: registered.repository,
            logger,
            batchSize: options.batchSize,
            afterBatch: async () => {
              await renew();
              await options.afterBatch?.();
            },
          });
          if (entries !== null) done.push({ collection: registered.collection.slug, entries });
        }
        return done;
      });
    },
    async previewRoutePattern(slug, pattern) {
      const { previous, next } = withPattern(slug, pattern);
      return routingChange(previous, next);
    },
    async setRoutePattern(slug, pattern, change) {
      const work = async () => {
        const { previous, next } = withPattern(slug, pattern);
        const routing = await routingChange(previous, next);
        if (routing === undefined) return;
        if (routing.changed > 0 && change.confirm !== true) {
          throw new MigrationError(
            `The new URL pattern of collection "${slug}" changes the address of ${routing.changed} published entries and needs confirmation`,
            "migration_needs_confirmation",
            { status: "needsConfirmation", routes: routing },
          );
        }
        const plan = planMigration({ kind: "collection", previous, next }, { renames: [] });
        const origin = lookup(state.collections, "collection").require(slug);
        const result = await applyMigration(database, plan, {
          source: origin.source,
          ...ownerOf(origin),
          confirm: true,
          snapshotDirectory: options.snapshotDirectory,
        });
        const failure = migrationFailure("collection", slug, result);
        if (failure !== null) throw failure;
        state.collections = withEntry(
          state.collections,
          slug,
          registerCollection(next, origin.source, origin.owner),
        );
        await transaction(database, (tx) => routes.rebuild(tx, next));
      };
      return change.lockHeld === true ? work() : withSchemaLock(work);
    },
  };
  // Changes that left the definitions as they were (a dry run) tell nothing.
  const told =
    <A extends unknown[], R>(work: (...args: A) => Promise<R>, always = false) =>
    async (...args: A): Promise<R> => {
      const before = currentRevision();
      const result = await work(...args);
      if (always || currentRevision() !== before) {
        options.changes?.emit("definitions:changed", {});
      }
      return result;
    };
  for (const kind of [registry.collections, registry.singletons, registry.taxonomies]) {
    const target = kind as unknown as Record<"create" | "update" | "remove", unknown>;
    type Work = (...args: unknown[]) => Promise<unknown>;
    target.create = told(kind.create as Work);
    target.update = told(kind.update as Work);
    target.remove = told(kind.remove as Work);
  }
  registry.importDefinitions = told(registry.importDefinitions);
  // The pattern is a setting too (the posts' permalink); its routes change either way.
  registry.setRoutePattern = told(registry.setRoutePattern, true);
  return registry;

  /** A collection defined in code, and the same one with another URL pattern. */
  function withPattern(slug: string, pattern: string): { previous: Collection; next: Collection } {
    const registered = lookup(state.collections, "collection").require(slug);
    const routing = registered.collection.routing;
    const bound =
      registered.source === "plugin" &&
      routing !== undefined &&
      routing !== false &&
      routing.setting !== undefined;
    if (registered.source !== "code" && !bound) {
      throw new Error(`The URL pattern of "${slug}" is changed with its definition`);
    }
    const previous = registered.collection;
    const setting = bound ? { setting: routing.setting } : {};
    const next = parseDefinition(
      CollectionSchema,
      { ...previous, routing: { pattern, ...setting } },
      ["routing", "pattern"],
    );
    return { previous, next };
  }
}
