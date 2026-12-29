import {
  type Database,
  deleteTerm,
  getTerm,
  insertTerm,
  listTerms,
  type MenuItemUsage,
  menuItemUsage,
  recordSlugChange,
  type Session,
  sessionOf,
  type TermChanges,
  type TermUsage as TermFieldUsage,
  type TermQuery,
  type TermRecord,
  termSlugsLike,
  termUsage,
  transaction,
  updateTerm,
  uuidv7,
} from "@coreleaf/db";
import {
  type CreateTermInput,
  CreateTermInputSchema,
  EntrySlugSchema,
  MAX_ENTRY_SLUG_LENGTH,
  slugify,
  type Taxonomy,
  type UpdateTermInput,
  UpdateTermInputSchema,
} from "@coreleaf/schema";
import {
  type AccessOptions,
  type Actor,
  type CapabilityRegistry,
  createCapabilityRegistry,
} from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import { ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import type { SchemaRegistry } from "./registry.ts";
import { syncTermRoute } from "./term-routes.ts";
import { parse } from "./values.ts";

export type Term = TermRecord;

/** What deleting a term would change: entries and singletons that use it, and menu items. */
export interface TermUsage extends TermFieldUsage {
  /** Menus with items that point to the term; deleting it deletes them (ADR 0031). */
  menus: MenuItemUsage[];
}

export type DeleteTermResult =
  | { status: "needsConfirmation"; usage: TermUsage }
  | { status: "deleted"; usage: TermUsage };

export interface TermsServiceOptions {
  database: Database;
  registry: SchemaRegistry;
  /** Roles and capabilities (ADR 0009). Default: the built-in roles. */
  capabilities?: CapabilityRegistry | undefined;
  /** Told after each committed change of a term (ADR 0028). Default: none. */
  changes?: ChangeEvents | undefined;
  /** Clock, for tests. */
  now?: (() => Date) | undefined;
}

/**
 * Anyone may read terms; changing them, and the usage dry run, need
 * `terms:manage` (ADR 0009). Assigning terms to an entry is part of editing it.
 */
export interface TermsService {
  create(taxonomy: string, input: CreateTermInput, options: AccessOptions): Promise<Term>;
  get(taxonomy: string, id: string, options: AccessOptions): Promise<Term>;
  list(
    taxonomy: string,
    query: TermQuery,
    options: AccessOptions,
  ): Promise<{ items: Term[]; total: number }>;
  update(
    taxonomy: string,
    id: string,
    input: UpdateTermInput,
    options: AccessOptions,
  ): Promise<Term>;
  /** What deleting the term would change: entries and singletons that use it. */
  usage(taxonomy: string, id: string, options: AccessOptions): Promise<TermUsage>;
  /**
   * Deletes a term: children move to its parent, assignments go, `term` fields
   * are cleared, menu items that point to it are deleted. A term in use needs
   * `confirm` (ADR 0013, ADR 0031).
   */
  delete(
    taxonomy: string,
    id: string,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<DeleteTermResult>;
}

export function createTermsService(options: TermsServiceOptions): TermsService {
  const { database, registry } = options;
  const now = options.now ?? (() => new Date());
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const collectionOf = (slug: string) => registry.collections.get(slug);
  /** After the commit: the term's pages, and those that list its taxonomy. */
  const changed = (taxonomy: string, id: string) =>
    options.changes?.emit("term:changed", { taxonomy, id });
  const requireManage = (actor: Actor) =>
    capabilities.require(actor, "terms:manage", "manage taxonomy terms");

  /** A taxonomy whose plugin is not running is not served (ADR 0044), except to editors. */
  function checkServed(actor: Actor, slug: string): void {
    if (actor.type === "system" || registry.isServed("taxonomy", slug)) return;
    if (capabilities.can(actor, "content:edit")) return;
    throw new NotFoundError(`Taxonomy not found: "${slug}"`);
  }

  async function load(session: Session, taxonomy: Taxonomy, id: string): Promise<Term> {
    const term = await getTerm(session, id);
    if (term === null || term.taxonomy !== taxonomy.slug) {
      throw new NotFoundError(`Term not found: "${id}"`);
    }
    return term;
  }

  /** Parents only in hierarchical taxonomies; same taxonomy; no cycles. */
  async function checkParent(
    session: Session,
    taxonomy: Taxonomy,
    id: string,
    parent: string | null,
  ): Promise<void> {
    if (parent === null) return;
    if (!taxonomy.hierarchical) {
      throw ValidationError.at(["parent"], "The taxonomy is not hierarchical");
    }
    const found = await getTerm(session, parent);
    if (found === null || found.taxonomy !== taxonomy.slug) {
      throw ValidationError.at(["parent"], `Not found: "${parent}"`);
    }
    let current: string | null = parent;
    for (let depth = 0; current !== null; depth += 1) {
      if (current === id) throw ValidationError.at(["parent"], "A term cannot be its own ancestor");
      if (depth > 10_000) throw ValidationError.at(["parent"], "The hierarchy is too deep");
      current = (await getTerm(session, current))?.parent ?? null;
    }
  }

  async function typedSlug(session: Session, taxonomy: string, id: string, input: string) {
    const slug = slugify(input);
    if (slug.length === 0) throw ValidationError.at(["slug"], "The slug needs letters or digits");
    parse(EntrySlugSchema, slug);
    const taken = await termSlugsLike(session, taxonomy, slug, id);
    if (taken.includes(slug)) throw new ConflictError(`Slug already in use: "${slug}"`);
    return slug;
  }

  async function freeSlug(session: Session, taxonomy: string, id: string, base: string) {
    const taken = await termSlugsLike(session, taxonomy, base, id);
    if (!taken.includes(base)) return base;
    const root =
      base.length > MAX_ENTRY_SLUG_LENGTH - 6
        ? base.slice(0, MAX_ENTRY_SLUG_LENGTH - 6).replace(/-+$/, "")
        : base;
    const used = new Set(root === base ? taken : await termSlugsLike(session, taxonomy, root, id));
    for (let n = 2; ; n += 1) {
      if (!used.has(`${root}-${n}`)) return `${root}-${n}`;
    }
  }

  async function usageOf(session: Session, id: string): Promise<TermUsage> {
    const fields = await termUsage(session, id, [
      ...registry.collections.list().map((c) => c.tables),
      ...registry.singletons.list().map((s) => s.tables),
    ]);
    return { ...fields, menus: await menuItemUsage(session, { termId: id }) };
  }

  return {
    async create(slug, rawInput, { actor }) {
      requireManage(actor);
      const { taxonomy } = registry.taxonomies.require(slug);
      const input = parse(CreateTermInputSchema, rawInput);
      const created = await transaction(database, async (session) => {
        const id = uuidv7();
        await checkParent(session, taxonomy, id, input.parent ?? null);
        const generated = slugify(input.name);
        const time = now().toISOString();
        const term: Term = {
          id,
          taxonomy: taxonomy.slug,
          slug:
            input.slug === undefined
              ? await freeSlug(session, taxonomy.slug, id, generated.length > 0 ? generated : id)
              : await typedSlug(session, taxonomy.slug, id, input.slug),
          name: input.name,
          description: input.description ?? null,
          parent: input.parent ?? null,
          position: input.position ?? null,
          createdAt: time,
          updatedAt: time,
        };
        await insertTerm(session, term);
        await syncTermRoute(session, taxonomy, term, collectionOf);
        return term;
      });
      changed(taxonomy.slug, created.id);
      return created;
    },

    async get(slug, id, { actor }) {
      const { taxonomy } = registry.taxonomies.require(slug);
      checkServed(actor, slug);
      return load(sessionOf(database), taxonomy, id);
    },

    async list(slug, query, { actor }) {
      const { taxonomy } = registry.taxonomies.require(slug);
      checkServed(actor, slug);
      return listTerms(sessionOf(database), taxonomy.slug, query);
    },

    async update(slug, id, rawInput, { actor }) {
      requireManage(actor);
      const { taxonomy } = registry.taxonomies.require(slug);
      const input = parse(UpdateTermInputSchema, rawInput);
      const updated = await transaction(database, async (session) => {
        const current = await load(session, taxonomy, id);
        const changes: TermChanges = {};
        if (input.name !== undefined) changes.name = input.name;
        if (input.description !== undefined) changes.description = input.description;
        if (input.position !== undefined) changes.position = input.position;
        if (input.parent !== undefined) {
          await checkParent(session, taxonomy, id, input.parent);
          changes.parent = input.parent;
        }
        // A term's slug only changes when edited; every change is kept for redirects.
        let renamed = false;
        if (input.slug !== undefined) {
          const next = await typedSlug(session, taxonomy.slug, id, input.slug);
          if (next !== current.slug) {
            changes.slug = next;
            renamed = true;
          }
        }
        await updateTerm(session, id, changes, now().toISOString());
        if (renamed && changes.slug !== undefined) {
          // Its page moves with it; the old path answers 301 (ADR 0027).
          const moved = await syncTermRoute(
            session,
            taxonomy,
            { id, slug: changes.slug },
            collectionOf,
          );
          await recordSlugChange(
            session,
            { type: "term", id },
            current.slug,
            moved?.locale ?? null,
            now().toISOString(),
            moved?.previous ?? null,
          );
        }
        return load(session, taxonomy, id);
      });
      changed(taxonomy.slug, id);
      return updated;
    },

    async usage(slug, id, { actor }) {
      requireManage(actor);
      const { taxonomy } = registry.taxonomies.require(slug);
      const session = sessionOf(database);
      await load(session, taxonomy, id);
      return usageOf(session, id);
    },

    async delete(slug, id, deleteOptions) {
      requireManage(deleteOptions.actor);
      const { taxonomy } = registry.taxonomies.require(slug);
      const result = await transaction(database, async (session): Promise<DeleteTermResult> => {
        await load(session, taxonomy, id);
        const usage = await usageOf(session, id);
        const inUse = usage.items.length > 0 || usage.menus.length > 0;
        if (inUse && deleteOptions.confirm !== true) {
          return { status: "needsConfirmation", usage };
        }
        await deleteTerm(session, id);
        return { status: "deleted", usage };
      });
      if (result.status === "deleted") changed(taxonomy.slug, id);
      return result;
    },
  };
}
