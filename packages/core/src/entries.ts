import {
  childEntryIds,
  countEntriesByStatus,
  type Database,
  deleteSetting,
  type EntryQuery,
  type EntryRecord,
  type EntryRecordChanges,
  type EntryStatusCount,
  type EntryValues,
  type EntryVisibility,
  entryParent,
  getRevision,
  insertRevision,
  isSlugConflict,
  listRevisions,
  menuItemUsage,
  missingReferences,
  type Revision,
  readSetting,
  recentEntryIds,
  recordSlugChange,
  routeOfEntry,
  type Session,
  type StoredEntry,
  sessionOf,
  setEntryContentMedia,
  setEntryPositions,
  setEntryTerms,
  setSearchLabels,
  siblingEntryIds,
  slugsLike,
  termIdsBySlug,
  transaction,
  uuidv7,
} from "@coreleaf/db";
import {
  type Collection,
  type ContentRegistry,
  type CreateEntryInput,
  CreateEntryInputSchema,
  canonicalLocale,
  collectionToEntrySchema,
  EntrySlugSchema,
  type EntryStatus,
  type FilterParams,
  FilterParamsSchema,
  hasManualOrder,
  MAX_ENTRY_SLUG_LENGTH,
  type MoveEntryInput,
  MoveEntryInputSchema,
  type PreviewEntryInput,
  PreviewEntryInputSchema,
  parseFilters,
  RESERVED_ENTRY_SLUGS,
  resolveSlugSource,
  slugify,
  type UpdateEntryInput,
  UpdateEntryInputSchema,
  type ValidationMode,
  type Values,
  validationModeFor,
  withDefaults,
  withoutInternal,
  withoutNulls,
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
  ConflictError,
  MigrationError,
  NotFoundError,
  NotImplementedError,
  staleVersion,
  ValidationError,
  type ValidationIssue,
} from "./errors.ts";
import { createHooks, type Hooks, type UpdateReason } from "./hooks.ts";
import { resolveLocale } from "./locales.ts";
import type { RegisteredCollection, SchemaRegistry } from "./registry.ts";
import {
  baseContent,
  contentMedia,
  richTextFields,
  standIn,
  untouchedForeignDocuments,
} from "./rich-text.ts";
import { createRouteSync, type EntryRoute } from "./routes.ts";
import { entrySearchLabel } from "./search-labels.ts";
import { checkReferences, parse, zodIssues } from "./values.ts";

/** An entry as the engine returns it. */
export interface Entry extends EntryRecord {
  values: EntryValues;
  /** Term ids for each taxonomy in `supports.taxonomies`, in order (ADR 0013). */
  terms: Record<string, string[]>;
  /** The values do not pass the publish rules (ADR 0007), whatever the status. */
  incomplete: boolean;
}

export interface EntryListQuery extends Omit<EntryQuery, "locale" | "search" | "fieldFilters"> {
  filters?: FilterParams | undefined;
  locale?: string | undefined;
  /**
   * Text in the slug or in the entry's search label (its `slugSource` value),
   * ignoring case and accents (`foldForSearch`); `%` and `_` match only themselves.
   */
  q?: string | undefined;
  /**
   * Entries whose relation field holds one of the ids, per field; every field
   * listed must match (a template's `related` filters, ADR 0027). An internal
   * field is refused, as a public filter on it would reveal its values.
   */
  related?: readonly { field: string; ids: readonly string[] }[] | undefined;
}

export interface EntriesServiceOptions {
  database: Database;
  registry: SchemaRegistry;
  /**
   * Validates `richText` documents and says which of their attributes are
   * media. Default: structural validation, and the base nodes' media.
   */
  content?: ContentRegistry | undefined;
  /** Roles and capabilities (ADR 0009). Default: the built-in roles. */
  capabilities?: CapabilityRegistry | undefined;
  /** Hooks of the entry lifecycle (ADR 0008). Default: none. */
  hooks?: Hooks | undefined;
  /**
   * The named templates the active theme offers for a collection (ADR 0027),
   * read on every write: an entry's `template` is one of them, `null`, or the
   * value it already has. Default: none offered.
   */
  templates?: ((collection: string) => readonly string[]) | undefined;
  /**
   * Told after each commit that changes what the public site shows (ADR
   * 0028): an entry that is, was or becomes published. Default: none.
   */
  changes?: ChangeEvents | undefined;
  /** Clock, for tests. */
  now?: (() => Date) | undefined;
}

/** What the public site shows: published and outside the trash. */
const shown = (entry: Entry): boolean => entry.status === "published" && entry.deletedAt === null;

/**
 * Every operation takes the actor and checks its capabilities before any hook
 * runs (ADR 0009). Entries the actor may not see are reported as not found.
 */
export interface EntriesService {
  /** The actor becomes the author. */
  create(collection: string, input: CreateEntryInput, options: AccessOptions): Promise<Entry>;
  get(collection: string, id: string, options: AccessOptions): Promise<Entry>;
  /**
   * The public path of an entry the caller already read: served, or the one
   * it will have once published (ADR 0016); `null` without routes.
   */
  routeOf(entry: Entry): Promise<EntryRoute | null>;
  /**
   * Live entries by collection and status, across the collections the actor
   * reaches, as the actor may see them (the admin's dashboard; ADR 0051).
   */
  counts(options: AccessOptions): Promise<EntryStatusCount[]>;
  /**
   * The live entries edited last across the collections the actor reaches,
   * newest first, as the actor may see them: 10 by default, 50 at most.
   */
  recent(
    query: { limit?: number | undefined },
    options: AccessOptions,
  ): Promise<{ collection: string; entry: Entry }[]>;
  /** Only the entries the actor may see. */
  list(
    collection: string,
    query: EntryListQuery,
    options: AccessOptions,
  ): Promise<{ items: Entry[]; total: number }>;
  update(
    collection: string,
    id: string,
    input: UpdateEntryInput,
    options: AccessOptions,
  ): Promise<Entry>;
  /**
   * A saved entry with the entry form's unsaved values laid over it, in
   * memory, for its preview (ADR 0027): the values are checked in draft
   * mode, the slug and the template as an update would check them. Needs
   * read access to the entry; saves nothing and calls no hook.
   */
  preview(
    collection: string,
    id: string,
    input: PreviewEntryInput,
    options: AccessOptions,
  ): Promise<Entry>;
  /** Moves an entry to the trash, whatever its status. */
  trash(collection: string, id: string, options: AccessOptions): Promise<Entry>;
  /** Takes an entry out of the trash as a `draft`, keeping `publishedAt` (ADR 0012). */
  restore(collection: string, id: string, options: AccessOptions): Promise<Entry>;
  /**
   * Deletes an entry and its revisions for good. Only an entry something
   * depends on needs `confirm`: the page chosen as front page or posts page
   * (`details.reading`; those settings are cleared in the same transaction,
   * ADR 0027) and an entry in menus (`details.menus`; its items are deleted,
   * ADR 0031).
   */
  deletePermanently(
    collection: string,
    id: string,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<void>;
  /** Needs permission to edit the entry. */
  revisions(collection: string, id: string, options: AccessOptions): Promise<Revision[]>;
  /**
   * Moves an entry of a hierarchical collection under `parentId`, next to a
   * sibling, and renumbers the siblings, in one transaction. A new parent
   * changes the paths of the entry and its descendants: the old ones go to the
   * slug history, and when published entries move the move needs `confirm`
   * (`migration_needs_confirmation`, with `details.routes`).
   */
  move(
    collection: string,
    id: string,
    input: MoveEntryInput,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<Entry>;
  /** Puts the values of a revision back, as a new change; the status does not change. */
  restoreRevision(
    collection: string,
    id: string,
    revisionId: string,
    options: AccessOptions,
  ): Promise<Entry>;
}

/** Statuses visible on the site: changing such an entry needs `content:publish`. */
const LIVE_STATUSES: readonly EntryStatus[] = ["published", "scheduled"];
/** Statuses an actor without `content:publish` may move between (ADR 0009). */
const EDITORIAL_STATUSES: readonly EntryStatus[] = ["draft", "review"];

/** The Reading settings that name a page (ADR 0027). */
const READING_PAGE_SETTINGS = ["reading.frontPage", "reading.postsPage"] as const;
type ReadingPageSetting = (typeof READING_PAGE_SETTINGS)[number];

/** The Reading settings whose stored value is this entry. */
async function readingSettingsOf(session: Session, id: string): Promise<ReadingPageSetting[]> {
  const keys: ReadingPageSetting[] = [];
  for (const key of READING_PAGE_SETTINGS) {
    if ((await readSetting(session, key)) === id) keys.push(key);
  }
  return keys;
}

const readingLabel = (key: ReadingPageSetting) =>
  key === "reading.frontPage" ? "front page" : "posts page";

export function createEntriesService(options: EntriesServiceOptions): EntriesService {
  const { database, registry } = options;
  const content = options.content ?? baseContent;
  const collections = registry.collections;
  const hooks = options.hooks ?? createHooks();
  /**
   * After a commit: an event when the site shows the entry before or after
   * it, never for a draft that stays a draft (ADR 0028).
   */
  const changed = (
    collection: string,
    before: Entry | null,
    after: Entry | null,
    also: readonly string[] = [],
  ): void => {
    const id = after?.id ?? before?.id;
    if (id === undefined) return;
    const visible = (before !== null && shown(before)) || (after !== null && shown(after));
    if (!visible && also.length === 0) return;
    options.changes?.emit("entries:changed", { collection, ids: [...new Set([id, ...also])] });
  };
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  // Public paths of published entries (ADR 0016), kept in the same transaction as each write.
  const routes = createRouteSync({ collection: (slug) => collections.get(slug), now: () => now() });

  const authorOf = (actor: Actor): string | null => (actor.type === "user" ? actor.id : null);
  const owns = (actor: Actor, record: EntryRecord): boolean =>
    actor.type === "user" && record.author === actor.id;

  /** Own entries, published ones and, with capabilities, private and trashed ones. */
  function canSee(actor: Actor, record: EntryRecord): boolean {
    if (actor.type === "system" || owns(actor, record)) return true;
    if (record.deletedAt !== null) return capabilities.can(actor, "content:delete_others");
    return record.status === "published" || capabilities.can(actor, "content:read_private");
  }

  /** What a signed-in or anonymous reader may see; `undefined` for the system, which sees everything. */
  function visibilityOf(actor: Actor): EntryVisibility | undefined {
    return actor.type === "system"
      ? undefined
      : {
          author: authorOf(actor),
          readPrivate: capabilities.can(actor, "content:read_private"),
          trashOfOthers: capabilities.can(actor, "content:delete_others"),
        };
  }

  /** The collections an actor reaches: the served ones, and every one for those who edit content. */
  function reachable(actor: Actor): RegisteredCollection[] {
    return collections
      .list()
      .filter(
        (registered) =>
          actor.type === "system" ||
          registry.isServed("collection", registered.collection.slug) ||
          capabilities.can(actor, "content:edit"),
      );
  }

  /**
   * A collection whose plugin is not running is not served (ADR 0044): it is
   * not found, except for those who edit content, who keep editing it.
   */
  function checkServed(actor: Actor, slug: string): void {
    if (actor.type === "system" || registry.isServed("collection", slug)) return;
    if (registry.collections.get(slug) === undefined) return;
    if (capabilities.can(actor, "content:edit")) return;
    throw new NotFoundError(`Collection not found: "${slug}"`);
  }

  /** Loads an entry the actor may see; others are not found, so they do not leak. */
  async function visible(
    session: Session,
    registered: RegisteredCollection,
    id: string,
    actor: Actor,
  ): Promise<StoredEntry> {
    const stored = await load(session, registered, id);
    if (!canSee(actor, stored.record)) throw new NotFoundError(`Entry not found: "${id}"`);
    return stored;
  }

  /** Moving into or out of `published`, `scheduled` or `archived` needs `content:publish`. */
  function checkStatusChange(actor: Actor, from: EntryStatus | null, to: EntryStatus): void {
    if (from === to) return;
    if ((from === null || EDITORIAL_STATUSES.includes(from)) && EDITORIAL_STATUSES.includes(to)) {
      return;
    }
    capabilities.require(actor, "content:publish", `move an entry to "${to}"`);
  }

  function checkCreate(actor: Actor, status: EntryStatus): void {
    capabilities.require(actor, "content:create", "create entries");
    checkStatusChange(actor, null, status);
  }

  /** Editing needs `content:edit` (own) or `content:edit_others`, and `content:publish` if live. */
  function checkEdit(actor: Actor, record: EntryRecord, nextStatus?: EntryStatus): void {
    capabilities.require(
      actor,
      owns(actor, record) ? "content:edit" : "content:edit_others",
      "edit this entry",
    );
    if (LIVE_STATUSES.includes(record.status)) {
      capabilities.require(actor, "content:publish", "change a published entry");
    }
    if (nextStatus !== undefined) checkStatusChange(actor, record.status, nextStatus);
  }

  /** Trash, restore and delete need `content:delete` (own) or `content:delete_others`. */
  function checkDelete(actor: Actor, record: EntryRecord): void {
    capabilities.require(
      actor,
      owns(actor, record) ? "content:delete" : "content:delete_others",
      "delete this entry",
    );
    if (record.deletedAt === null && LIVE_STATUSES.includes(record.status)) {
      capabilities.require(actor, "content:publish", "trash a published entry");
    }
  }
  const now = options.now ?? (() => new Date());
  const schemas = new WeakMap<Collection, Partial<Record<ValidationMode, z.ZodType<Values>>>>();

  function entrySchema(collection: Collection, mode: ValidationMode): z.ZodType<Values> {
    const cached = schemas.get(collection) ?? {};
    let schema = cached[mode];
    if (schema === undefined) {
      schema = collectionToEntrySchema(collection, {
        mode,
        ...(options.content !== undefined && {
          document: options.content.documentSchema,
          publishDocument: options.content.publishDocumentSchema,
        }),
      }) as z.ZodType<Values>;
      cached[mode] = schema;
      schemas.set(collection, cached);
    }
    return schema;
  }

  function toEntry(collection: Collection, stored: StoredEntry): Entry {
    const terms: Record<string, string[]> = {};
    for (const taxonomy of collection.supports.taxonomies) {
      terms[taxonomy] = stored.terms[taxonomy] ?? [];
    }
    return {
      ...stored.record,
      values: stored.values,
      terms,
      incomplete: !entrySchema(collection, "publish").safeParse(withoutNulls(stored.values))
        .success,
    };
  }

  /**
   * An entry as `actor` may read it (ADR 0043): internal fields only for those
   * who can edit entries, and the system (plugins with the permission).
   */
  function forReader(collection: Collection, entry: Entry, actor: Actor): Entry {
    if (capabilities.can(actor, "content:edit")) return entry;
    const values = withoutInternal(collection.fields, entry.values);
    return values === entry.values ? entry : { ...entry, values };
  }

  /** A new choice of template: `null`, or one the active theme offers for the collection. */
  function checkTemplate(collection: Collection, template: string | null): void {
    if (template === null) return;
    const offered = options.templates?.(collection.slug) ?? [];
    if (!offered.includes(template)) {
      throw ValidationError.at(
        ["template"],
        offered.length === 0
          ? `The active theme offers no named template for ${collection.slug}`
          : `The active theme does not offer the template "${template}" for ${collection.slug}; it offers ${offered.map((name) => `"${name}"`).join(", ")}`,
        "template_not_offered",
      );
    }
  }

  function checkStatus(status: EntryStatus): void {
    if (status === "scheduled") {
      throw new NotImplementedError(
        "Scheduled publishing is not available yet (phase 6); publish now or keep a draft",
      );
    }
  }

  function validateValues(collection: Collection, status: EntryStatus, values: Values): Values {
    const input = withoutNulls(values);
    const result = entrySchema(collection, validationModeFor(status)).safeParse(input);
    if (!result.success) throw new ValidationError(zodIssues(result.error, input, ["values"]));
    return result.data;
  }

  /** Taxonomies must be supported by the collection and terms must belong to them. */
  async function checkTerms(
    session: Session,
    collection: Collection,
    terms: Record<string, string[]>,
  ): Promise<void> {
    const issues: ValidationIssue[] = [];
    for (const [taxonomy, ids] of Object.entries(terms)) {
      if (!collection.supports.taxonomies.includes(taxonomy)) {
        issues.push({
          path: ["terms", taxonomy],
          message: `The collection does not use the taxonomy "${taxonomy}"`,
        });
        continue;
      }
      if (new Set(ids).size !== ids.length) {
        issues.push({ path: ["terms", taxonomy], message: "Duplicate terms" });
        continue;
      }
      const missing = new Set(await missingReferences(session, { kind: "term", taxonomy }, ids));
      ids.forEach((id, i) => {
        if (missing.has(id))
          issues.push({ path: ["terms", taxonomy, i], message: `Not found: "${id}"` });
      });
    }
    if (issues.length > 0) throw new ValidationError(issues);
  }

  async function writeTerms(
    session: Session,
    id: string,
    terms: Record<string, string[]> | undefined,
  ): Promise<void> {
    for (const [taxonomy, ids] of Object.entries(terms ?? {})) {
      await setEntryTerms(session, id, taxonomy, ids);
    }
  }

  /** The parent must be a live entry of the same collection, and not the entry or one of its descendants. */
  async function checkParent(
    session: Session,
    registered: RegisteredCollection,
    id: string,
    parent: string | null,
    key = "parent",
  ): Promise<void> {
    if (parent === null) return;
    if (!registered.collection.supports.hierarchical) {
      throw ValidationError.at([key], "The collection is not hierarchical");
    }
    const found = await entryParent(session, parent);
    if (found === null || found.collection !== registered.collection.slug || found.deleted) {
      throw ValidationError.at([key], `Not found: "${parent}"`);
    }
    let current: string | null = parent;
    for (let depth = 0; current !== null; depth += 1) {
      if (current === id) {
        throw ValidationError.at([key], "An entry cannot be moved under itself or its descendants");
      }
      if (depth > 10_000) throw ValidationError.at([key], "The hierarchy is too deep");
      current = (await entryParent(session, current))?.parent ?? null;
    }
  }

  function checkPosition(registered: RegisteredCollection, position: number | null | undefined) {
    if (position !== undefined && position !== null && !hasManualOrder(registered.collection)) {
      throw ValidationError.at(["position"], "The collection has no manual order");
    }
  }

  function checkPublishedAt(status: EntryStatus, publishedAt: string | null): void {
    if (
      status === "published" &&
      publishedAt !== null &&
      Date.parse(publishedAt) > now().getTime()
    ) {
      throw ValidationError.at(
        ["publishedAt"],
        "A published entry cannot have a future date; scheduling comes in phase 6",
      );
    }
  }

  /** A slug typed by hand: normalized, then refused if empty, reserved or taken. */
  async function typedSlug(
    session: Session,
    record: Pick<EntryRecord, "id" | "collection" | "locale">,
    input: string,
  ): Promise<string> {
    const slug = slugify(input);
    if (slug.length === 0) {
      throw ValidationError.at(["slug"], "The slug needs letters or digits", "slug_invalid");
    }
    parse(EntrySlugSchema, slug);
    if ((RESERVED_ENTRY_SLUGS as readonly string[]).includes(slug)) {
      throw ValidationError.at(["slug"], `Reserved slug: "${slug}"`, "slug_reserved");
    }
    const taken = await slugsLike(session, record.collection, record.locale, slug, record.id);
    if (taken.includes(slug)) {
      // A conflict, located on the field so a form shows it there (ADR 0017).
      throw new ConflictError(`Slug already in use: "${slug}"`, [
        { path: ["slug"], message: `Slug already in use: "${slug}"`, code: "slug_taken" },
      ]);
    }
    return slug;
  }

  /** A free slug for `base`, with `-2`, `-3`… when it is reserved or taken (ADR 0012). */
  async function freeSlug(
    session: Session,
    record: Pick<EntryRecord, "id" | "collection" | "locale">,
    base: string,
  ): Promise<string> {
    const reserved = (slug: string) => (RESERVED_ENTRY_SLUGS as readonly string[]).includes(slug);
    const taken = await slugsLike(session, record.collection, record.locale, base, record.id);
    if (!taken.includes(base) && !reserved(base)) return base;
    const root =
      base.length > MAX_ENTRY_SLUG_LENGTH - 6
        ? base.slice(0, MAX_ENTRY_SLUG_LENGTH - 6).replace(/-+$/, "")
        : base;
    const used = new Set(
      root === base
        ? taken
        : await slugsLike(session, record.collection, record.locale, root, record.id),
    );
    for (let n = 2; ; n += 1) {
      const candidate = `${root}-${n}`;
      if (!used.has(candidate)) return candidate;
    }
  }

  /** The slug generated from the source field, or from the id. */
  function generatedBase(collection: Collection, id: string, values: Values): string {
    const source = resolveSlugSource(collection);
    const text = source === null ? undefined : values[source];
    const slug = typeof text === "string" ? slugify(text) : "";
    return slug.length > 0 ? slug : id;
  }

  /** Keeps the entry's search label in step with its source value and slug. */
  async function writeSearchLabel(session: Session, collection: Collection, stored: StoredEntry) {
    await setSearchLabels(session, [
      {
        id: stored.record.id,
        label: entrySearchLabel(collection, { slug: stored.record.slug, values: stored.values }),
      },
    ]);
  }

  async function load(session: Session, registered: RegisteredCollection, id: string) {
    const stored = await registered.repository.get(session, id);
    if (stored === null) throw new NotFoundError(`Entry not found: "${id}"`);
    return stored;
  }

  async function saveRevision(
    session: Session,
    registered: RegisteredCollection,
    stored: StoredEntry,
    actor: Actor,
  ): Promise<void> {
    if (!registered.collection.supports.revisions) return;
    await insertRevision(session, {
      entryId: stored.record.id,
      status: stored.record.status,
      data: { record: stored.record, values: stored.values, terms: stored.terms },
      author: authorOf(actor),
      createdAt: stored.record.updatedAt,
    });
  }

  /** The entry and every entry under it, trashed ones included. */
  async function subtreeOf(session: Session, id: string): Promise<string[]> {
    const found = [id];
    for (let i = 0; i < found.length; i += 1) {
      found.push(...(await childEntryIds(session, found[i] ?? "")));
    }
    return found;
  }

  /** Runs a write; a slug taken by a concurrent writer becomes a `ConflictError`. */
  async function write<T>(work: (session: Session) => Promise<T>): Promise<T> {
    try {
      return await transaction(database, work);
    } catch (error) {
      if (isSlugConflict(error)) throw new ConflictError("Slug already in use");
      throw error;
    }
  }

  /** The entry changed between the read before the hooks and the write. */
  class VersionConflict extends ConflictError {}

  type ParsedUpdate = z.output<typeof UpdateEntryInputSchema>;

  /** The write of an update, in its transaction; the version must still be `readVersion`. */
  async function applyUpdate(
    session: Session,
    registered: RegisteredCollection,
    id: string,
    input: ParsedUpdate,
    readVersion: number,
    actor: Actor,
    reason: UpdateReason,
  ): Promise<Entry> {
    const { collection } = registered;
    const current = await load(session, registered, id);
    const { record } = current;
    if (record.version !== readVersion) {
      throw new VersionConflict("The entry was changed while the update was being prepared");
    }
    if (record.deletedAt !== null) {
      throw new ConflictError("The entry is in the trash; restore it first");
    }
    // Again on the input as the filters left it: a hook cannot publish for the actor.
    checkEdit(actor, record, input.status);
    const status = input.status ?? record.status;
    checkStatus(status);
    const patch: Values = input.values ?? {};
    for (const key of Object.keys(patch)) {
      if (!collection.fields.some((f) => f.name === key)) {
        throw ValidationError.at(["values", key], "Unknown field", "unrecognized_keys");
      }
    }
    // Publishing validates every document: what cannot be rendered is not published.
    const publishing = LIVE_STATUSES.includes(status) && !LIVE_STATUSES.includes(record.status);
    const kept = publishing
      ? []
      : untouchedForeignDocuments(collection.fields, options.content, current.values, patch);
    const validated = validateValues(
      collection,
      status,
      standIn({ ...current.values, ...patch }, kept),
    );
    await checkReferences(session, collection.fields, validated, content);
    if (input.terms !== undefined) await checkTerms(session, collection, input.terms);
    const changes: EntryRecordChanges = {};
    if (input.status !== undefined) changes.status = input.status;
    if (input.template !== undefined && input.template !== record.template) {
      // A revision brings back the template it had, offered now or not.
      if (reason !== "restoreRevision") checkTemplate(collection, input.template);
      changes.template = input.template;
    }

    let publishedAt = record.publishedAt;
    if (input.publishedAt !== undefined) publishedAt = input.publishedAt;
    if (status === "published" && publishedAt === null) publishedAt = now().toISOString();
    checkPublishedAt(status, publishedAt);
    if (publishedAt !== record.publishedAt) changes.publishedAt = publishedAt;

    // Slugs follow their source until edited by hand or first published (ADR 0012).
    // An entry counts as published once it has a `publishedAt`.
    let slug = record.slug;
    if (input.slug !== undefined) {
      slug = await typedSlug(session, record, input.slug);
      changes.slugManual = true;
    } else if (!record.slugManual && record.publishedAt === null) {
      const source = resolveSlugSource(collection);
      if (source !== null && source in patch) {
        const base = generatedBase(collection, id, validated);
        if (base !== record.slug) slug = await freeSlug(session, record, base);
      }
    }
    let historyWritten = false;
    if (slug !== record.slug) {
      changes.slug = slug;
      if (record.publishedAt !== null) {
        await recordSlugChange(
          session,
          { type: "entry", id },
          record.slug,
          record.locale,
          now().toISOString(),
          (await routeOfEntry(session, id))?.path ?? null,
        );
        historyWritten = true;
      }
    }

    const values: Values = {};
    for (const key of Object.keys(patch)) {
      if (!kept.includes(key)) values[key] = validated[key] ?? null;
    }
    const written = await registered.repository.update(
      session,
      id,
      changes,
      values,
      now().toISOString(),
      readVersion,
    );
    if (!written) throw new VersionConflict("The entry was changed by another write");
    await routes.sync(session, id, {
      historyWritten,
      descendants: changes.slug !== undefined,
    });
    await writeTerms(session, id, input.terms);
    const touched = richTextFields(collection.fields).filter((name) => name in values);
    await setEntryContentMedia(
      session,
      registered.tables,
      id,
      touched,
      contentMedia(content, values, touched),
    );
    const saved = await load(session, registered, id);
    await writeSearchLabel(session, collection, saved);
    await saveRevision(session, registered, saved, actor);
    return toEntry(collection, saved);
  }

  /**
   * An update with its hooks (ADR 0008). `before*` filters run outside the
   * transaction on the entry as read; the write checks that its version did
   * not move. With `expectedVersion`, a moved version is a conflict at once;
   * without it, a race with the hooks is retried once.
   */
  async function update(
    registered: RegisteredCollection,
    id: string,
    input: ParsedUpdate,
    actor: Actor,
    reason: UpdateReason,
  ): Promise<Entry> {
    const { collection } = registered;
    const context = { collection: collection.slug, actor };
    for (let attempt = 1; ; attempt += 1) {
      const current = toEntry(
        collection,
        await visible(sessionOf(database), registered, id, actor),
      );
      checkEdit(actor, current, input.status);
      if (current.deletedAt !== null) {
        throw new ConflictError("The entry is in the trash; restore it first");
      }
      if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
        throw staleVersion(
          `The entry was changed by someone else: version ${current.version}, expected ${input.expectedVersion}`,
          current.version,
        );
      }
      const filtered = parse(
        UpdateEntryInputSchema,
        await hooks.callFilter(
          "entry:beforeUpdate",
          input,
          { ...context, current, reason },
          UpdateEntryInputSchema,
        ),
      );
      let saved: Entry;
      try {
        saved = await write((session) =>
          applyUpdate(session, registered, id, filtered, current.version, actor, reason),
        );
      } catch (error) {
        if (error instanceof VersionConflict) {
          if (input.expectedVersion === undefined && attempt === 1) continue;
          if (input.expectedVersion === undefined) {
            throw new ConflictError(
              "The entry kept changing while the update was being prepared; try again",
            );
          }
          throw staleVersion(
            `The entry was changed by someone else while saving (expected version ${input.expectedVersion})`,
            (await registered.repository.get(sessionOf(database), id))?.record.version ?? null,
          );
        }
        throw error;
      }
      changed(registered.collection.slug, current, saved);
      await hooks.callAction("entry:afterUpdate", {
        ...context,
        previous: current,
        entry: saved,
        reason,
      });
      if (saved.status !== current.status) {
        await hooks.callAction("entry:statusChange", {
          ...context,
          entry: saved,
          from: current.status,
          to: saved.status,
        });
      }
      return saved;
    }
  }

  return {
    routeOf: (entry) => routes.routeOf(sessionOf(database), entry),

    async create(slug, rawInput, { actor }) {
      const registered = collections.require(slug);
      const { collection } = registered;
      const context = { collection: collection.slug, actor };
      const parsed = parse(CreateEntryInputSchema, rawInput);
      checkCreate(actor, parsed.status ?? "draft");
      const input = parse(
        CreateEntryInputSchema,
        await hooks.callFilter("entry:beforeCreate", parsed, context, CreateEntryInputSchema),
      );
      const status = input.status ?? "draft";
      // Again on the input as the filters left it: a hook cannot publish for the actor.
      checkCreate(actor, status);
      checkStatus(status);
      const values = validateValues(
        collection,
        status,
        withDefaults(collection.fields, input.values ?? {}),
      );
      checkPosition(registered, input.position);
      const entry = await write(async (session) => {
        await checkReferences(session, collection.fields, values, content);
        if (input.terms !== undefined) await checkTerms(session, collection, input.terms);
        const id = uuidv7();
        await checkParent(session, registered, id, input.parent ?? null);
        const locale = await resolveLocale(session, input.locale);
        const time = now().toISOString();
        const publishedAt = input.publishedAt ?? (status === "published" ? time : null);
        checkPublishedAt(status, publishedAt);
        checkTemplate(collection, input.template ?? null);
        const target = { id, collection: collection.slug, locale };
        const slugValue =
          input.slug === undefined
            ? await freeSlug(session, target, generatedBase(collection, id, values))
            : await typedSlug(session, target, input.slug);
        const record: EntryRecord = {
          ...target,
          slug: slugValue,
          slugManual: input.slug !== undefined,
          status,
          author: authorOf(actor),
          parent: input.parent ?? null,
          position: input.position ?? null,
          template: input.template ?? null,
          createdAt: time,
          updatedAt: time,
          publishedAt,
          deletedAt: null,
          version: 1,
        };
        await registered.repository.insert(session, record, values);
        await routes.sync(session, id);
        await writeTerms(session, id, input.terms);
        const rich = richTextFields(collection.fields);
        await setEntryContentMedia(
          session,
          registered.tables,
          id,
          rich,
          contentMedia(content, values, rich),
        );
        const saved = await load(session, registered, id);
        await writeSearchLabel(session, collection, saved);
        await saveRevision(session, registered, saved, actor);
        return toEntry(collection, saved);
      });
      changed(collection.slug, null, entry);
      await hooks.callAction("entry:afterCreate", { ...context, entry });
      await hooks.callAction("entry:statusChange", {
        ...context,
        entry,
        from: null,
        to: entry.status,
      });
      return entry;
    },

    async get(slug, id, { actor }) {
      const registered = collections.require(slug);
      checkServed(actor, slug);
      const entry = toEntry(
        registered.collection,
        await visible(sessionOf(database), registered, id, actor),
      );
      return forReader(registered.collection, entry, actor);
    },

    async counts({ actor }) {
      return countEntriesByStatus(sessionOf(database), {
        collections: reachable(actor).map((registered) => registered.collection.slug),
        visibleTo: visibilityOf(actor),
      });
    },

    async recent({ limit = 10 }, { actor }) {
      const session = sessionOf(database);
      const visibleTo = visibilityOf(actor);
      const bySlug = new Map(reachable(actor).map((item) => [item.collection.slug, item]));
      const refs = await recentEntryIds(session, {
        collections: [...bySlug.keys()],
        visibleTo,
        limit,
      });
      const found = new Map<string, Entry>();
      for (const slug of new Set(refs.map((ref) => ref.collection))) {
        const registered = bySlug.get(slug);
        if (registered === undefined) continue;
        const ids = refs.filter((ref) => ref.collection === slug).map((ref) => ref.id);
        const { items } = await registered.repository.list(session, {
          ids,
          visibleTo,
          limit: ids.length,
        });
        for (const item of items) {
          found.set(
            item.record.id,
            forReader(registered.collection, toEntry(registered.collection, item), actor),
          );
        }
      }
      return refs.flatMap((ref) => {
        const entry = found.get(ref.id);
        return entry === undefined ? [] : [{ collection: ref.collection, entry }];
      });
    },

    async list(slug, query, { actor }) {
      const registered = collections.require(slug);
      checkServed(actor, slug);
      let locale: string | undefined;
      if (query.locale !== undefined) {
        locale = canonicalLocale(query.locale) ?? undefined;
        if (locale === undefined)
          throw ValidationError.at(["locale"], `Invalid locale: "${query.locale}"`);
      }
      const { q, filters: rawFilters, related, ...rest } = query;
      const input = FilterParamsSchema.safeParse(rawFilters ?? {});
      if (!input.success) throw ValidationError.at(["filters"], "Invalid filters");
      const parsed = parseFilters(registered.collection.fields, input.data);
      if (parsed.issues.length > 0)
        throw ValidationError.at(
          [parsed.issues[0]?.parameter ?? "filters"],
          "Invalid filter or field is not filterable",
        );
      for (const filter of parsed.filters) {
        const field = registered.collection.fields.find((field) => field.name === filter.field);
        if (filter.op === "any" && field?.type === "term")
          filter.values = [
            ...(await termIdsBySlug(sessionOf(database), field.taxonomy, filter.values)).values(),
          ];
      }
      for (const { field: name, ids } of related ?? []) {
        const field = registered.collection.fields.find((field) => field.name === name);
        if (field?.type !== "relation" || field.public === false)
          throw ValidationError.at(["related", name], "Not a public relation field");
        parsed.filters.push({ field: name, op: "any", values: [...ids] });
      }
      const search = q === undefined ? undefined : { text: q };
      const { items, total } = await registered.repository.list(sessionOf(database), {
        ...rest,
        fieldFilters: parsed.filters,
        locale,
        search,
        visibleTo: visibilityOf(actor),
      });
      return {
        items: items.map((item) =>
          forReader(registered.collection, toEntry(registered.collection, item), actor),
        ),
        total,
      };
    },

    async update(slug, id, rawInput, { actor }) {
      const registered = collections.require(slug);
      const input = parse(UpdateEntryInputSchema, rawInput);
      return update(registered, id, input, actor, "update");
    },

    async preview(collectionSlug, id, rawInput, { actor }) {
      const registered = collections.require(collectionSlug);
      const { collection } = registered;
      const input = parse(PreviewEntryInputSchema, rawInput);
      const current = toEntry(
        collection,
        await visible(sessionOf(database), registered, id, actor),
      );
      // Only what the form sends is checked: every field is optional in draft
      // mode, and the stored values were checked when they were saved.
      const validated = validateValues(collection, "draft", input.values);
      // A field the form cleared stays cleared: validation leaves nulls out.
      const cleared = Object.keys(input.values).filter((key) => input.values[key] === null);
      const values: Values = {
        ...current.values,
        ...Object.fromEntries(cleared.map((key) => [key, null])),
        ...validated,
      };
      const typed = input.slug?.trim();
      const slug =
        typed === undefined || typed === "" || slugify(typed) === current.slug
          ? current.slug
          : await typedSlug(sessionOf(database), current, typed);
      const template = input.template === undefined ? current.template : input.template;
      if (template !== current.template) checkTemplate(collection, template);
      return {
        ...current,
        slug,
        template,
        // A preview shows the page as the public will see it (ADR 0043).
        values: withoutInternal(collection.fields, values),
        incomplete: !entrySchema(collection, "publish").safeParse(withoutNulls(values)).success,
      };
    },

    async trash(slug, id, { actor }) {
      const registered = collections.require(slug);
      const { collection } = registered;
      const context = { collection: collection.slug, actor };
      const current = toEntry(
        collection,
        await visible(sessionOf(database), registered, id, actor),
      );
      checkDelete(actor, current);
      if (current.deletedAt !== null) return current;
      await hooks.callAction("entry:beforeTrash", { ...context, entry: current });
      const entry = await write(async (session) => {
        const { record } = await load(session, registered, id);
        if (record.deletedAt === null) {
          const time = now().toISOString();
          await registered.repository.update(session, id, { deletedAt: time }, {}, time);
          await routes.sync(session, id);
        }
        return toEntry(collection, await load(session, registered, id));
      });
      changed(collection.slug, current, entry);
      await hooks.callAction("entry:afterTrash", { ...context, entry });
      return entry;
    },

    async restore(slug, id, { actor }) {
      const registered = collections.require(slug);
      const { collection } = registered;
      const context = { collection: collection.slug, actor };
      const current = toEntry(
        collection,
        await visible(sessionOf(database), registered, id, actor),
      );
      checkDelete(actor, current);
      if (current.deletedAt === null) throw new ConflictError("The entry is not in the trash");
      await hooks.callAction("entry:beforeRestore", { ...context, entry: current });
      const entry = await write(async (session) => {
        const { record } = await load(session, registered, id);
        if (record.deletedAt === null) throw new ConflictError("The entry is not in the trash");
        // Another entry may have taken the slug while this one was in the trash.
        const taken = await slugsLike(session, record.collection, record.locale, record.slug, id);
        if (taken.includes(record.slug)) {
          throw new ConflictError(
            `Slug "${record.slug}" was taken while the entry was in the trash; change one of the two slugs first`,
          );
        }
        const changes: EntryRecordChanges = { deletedAt: null, status: "draft" };
        await registered.repository.update(session, id, changes, {}, now().toISOString());
        await routes.sync(session, id);
        return toEntry(collection, await load(session, registered, id));
      });
      changed(collection.slug, current, entry);
      await hooks.callAction("entry:afterRestore", { ...context, entry });
      if (current.status !== entry.status) {
        await hooks.callAction("entry:statusChange", {
          ...context,
          entry,
          from: current.status,
          to: entry.status,
        });
      }
      return entry;
    },

    async deletePermanently(slug, id, { actor, confirm }) {
      const registered = collections.require(slug);
      const { collection } = registered;
      const context = { collection: collection.slug, actor };
      const current = toEntry(
        collection,
        await visible(sessionOf(database), registered, id, actor),
      );
      checkDelete(actor, current);
      const reading = await readingSettingsOf(sessionOf(database), id);
      const menus = await menuItemUsage(sessionOf(database), { entryId: id });
      if ((reading.length > 0 || menus.length > 0) && confirm !== true) {
        const losses = [
          ...(reading.length > 0
            ? [`is the site's ${reading.map(readingLabel).join(" and ")} (cleared)`]
            : []),
          ...(menus.length > 0
            ? [`is in ${menus.length} ${menus.length === 1 ? "menu" : "menus"} (items deleted)`]
            : []),
        ];
        throw new MigrationError(
          `"${current.slug}" ${losses.join(" and ")}; deleting it for good needs confirmation`,
          "migration_needs_confirmation",
          { reading, menus },
        );
      }
      await hooks.callAction("entry:beforeDelete", { ...context, entry: current });
      await write(async (session) => {
        await load(session, registered, id);
        // Back to the defaults: the posts' index at /, no posts page.
        for (const key of await readingSettingsOf(session, id)) await deleteSetting(session, key);
        await registered.repository.delete(session, id);
      });
      changed(collection.slug, current, null);
      await hooks.callAction("entry:afterDelete", { ...context, entry: current });
    },

    async revisions(slug, id, { actor }) {
      const registered = collections.require(slug);
      const session = sessionOf(database);
      const { record } = await visible(session, registered, id, actor);
      capabilities.require(
        actor,
        owns(actor, record) ? "content:edit" : "content:edit_others",
        "see the revisions of this entry",
      );
      return listRevisions(session, id);
    },

    async move(slug, id, rawInput, { actor, confirm }) {
      const registered = collections.require(slug);
      const { collection } = registered;
      const input = parse(MoveEntryInputSchema, rawInput);
      if (!hasManualOrder(collection)) {
        throw ValidationError.at(["parentId"], "The collection has no manual order");
      }
      // A sortable collection without a hierarchy orders its entries at the top level only.
      if (!collection.supports.hierarchical && input.parentId !== null) {
        throw ValidationError.at(["parentId"], "The collection is not hierarchical");
      }
      let moved: string[] = [];
      const entry = await write(async (session) => {
        const { record } = await visible(session, registered, id, actor);
        checkEdit(actor, record);
        if (record.deletedAt !== null) {
          throw new ConflictError("The entry is in the trash; restore it first");
        }
        if (record.version !== input.expectedVersion) {
          throw staleVersion(
            `The entry was changed by someone else: version ${record.version}, expected ${input.expectedVersion}`,
            record.version,
          );
        }
        await checkParent(session, registered, id, input.parentId, "parentId");

        // The new order of the siblings, the entry placed by id.
        const order = (await siblingEntryIds(session, slug, record.locale, input.parentId)).filter(
          (sibling) => sibling !== id,
        );
        let index = order.length;
        const sibling = input.before ?? input.after;
        if (sibling !== undefined) {
          const at = order.indexOf(sibling);
          if (at === -1) {
            throw ValidationError.at(
              [input.before !== undefined ? "before" : "after"],
              `Not an entry under the new parent: "${sibling}"`,
            );
          }
          index = input.before !== undefined ? at : at + 1;
        }
        order.splice(index, 0, id);

        const parentChanged = input.parentId !== record.parent;
        const subtree = parentChanged ? await subtreeOf(session, id) : [];
        const before = new Map<string, string | null>();
        for (const entry of subtree) {
          before.set(entry, (await routeOfEntry(session, entry))?.path ?? null);
        }
        const changes: EntryRecordChanges = { position: index };
        if (parentChanged) changes.parent = input.parentId;
        const written = await registered.repository.update(
          session,
          id,
          changes,
          {},
          now().toISOString(),
          record.version,
        );
        if (!written)
          throw staleVersion("The entry was changed by someone else while moving", null);
        await setEntryPositions(session, order);

        if (parentChanged) {
          // Same rules as a permalink change: the old paths go to the slug
          // history, and a path in use is a conflict (ADR 0016).
          await routes.sync(session, id, { descendants: true });
          const changes: { entryId: string; from: string | null; to: string | null }[] = [];
          for (const entry of subtree) {
            const from = before.get(entry) ?? null;
            const to = (await routeOfEntry(session, entry))?.path ?? null;
            if (from !== to) changes.push({ entryId: entry, from, to });
          }
          if (changes.length > 0 && confirm !== true) {
            // Thrown inside the transaction: nothing of the move is kept.
            throw new MigrationError(
              `Moving "${record.slug}" changes the address of ${changes.length} published entries and needs confirmation`,
              "migration_needs_confirmation",
              { routes: { changed: changes.length, changes } },
            );
          }
          moved = changes.map(({ entryId }) => entryId);
        }
        const saved = await load(session, registered, id);
        await saveRevision(session, registered, saved, actor);
        return toEntry(collection, saved);
      });
      // Its place among its siblings, and the paths a new parent changed.
      changed(collection.slug, null, entry, moved);
      return entry;
    },

    async restoreRevision(slug, id, revisionId, { actor }) {
      const registered = collections.require(slug);
      checkEdit(actor, (await visible(sessionOf(database), registered, id, actor)).record);
      const revision = await getRevision(sessionOf(database), revisionId);
      if (revision === null || revision.entryId !== id) {
        throw new NotFoundError(`Revision not found: "${revisionId}"`);
      }
      const data = revision.data as {
        record?: { template?: unknown };
        values?: Values;
        terms?: Record<string, string[]>;
      } | null;
      const values: Values = {};
      for (const field of registered.collection.fields) {
        values[field.name] = data?.values?.[field.name] ?? null;
      }
      // Terms deleted since the revision are skipped (ADR 0013).
      const terms: Record<string, string[]> = {};
      const session = sessionOf(database);
      for (const taxonomy of registered.collection.supports.taxonomies) {
        const ids = data?.terms?.[taxonomy] ?? [];
        const missing = new Set(await missingReferences(session, { kind: "term", taxonomy }, ids));
        terms[taxonomy] = ids.filter((termId) => !missing.has(termId));
      }
      // Revisions made before named templates existed have none.
      const template = typeof data?.record?.template === "string" ? data.record.template : null;
      return update(registered, id, { values, terms, template }, actor, "restoreRevision");
    },
  };
}
