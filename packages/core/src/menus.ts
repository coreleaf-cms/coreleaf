import {
  type Database,
  deleteMenu,
  entryRecord,
  getMenu,
  getTerm,
  insertMenu,
  listMenuItems,
  listMenuLocations,
  listMenus,
  type MenuItemRecord,
  type MenuItemTarget,
  type MenuLocationRecord,
  type MenuRecord,
  type MenuSummary,
  menuItemTargets,
  replaceMenuItems,
  type Session,
  sessionOf,
  setMenuLocation,
  transaction,
  updateMenu,
  uuidv7,
} from "@coreleaf/db";
import {
  type CreateMenuInput,
  CreateMenuInputSchema,
  MenuLocationNameSchema,
  type MenuTarget,
  resolveSlugSource,
  type UpdateMenuInput,
  UpdateMenuInputSchema,
} from "@coreleaf/schema";
import {
  type AccessOptions,
  type Actor,
  type CapabilityRegistry,
  createCapabilityRegistry,
} from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import { NotFoundError, staleVersion, ValidationError, type ValidationIssue } from "./errors.ts";
import { readLocaleSettings } from "./locales.ts";
import type { SchemaRegistry } from "./registry.ts";
import { parse } from "./values.ts";

/**
 * Why an item does not show on the site (ADR 0031):
 * - `unpublished`: its entry has no public page (a draft, scheduled, or a collection without routing);
 * - `trashed`: its entry is in the trash;
 * - `noRoute`: its term has no page (a taxonomy without routing);
 * - `noArchive`: its collection no longer has `archive: true`;
 * - `collectionMissing`: its collection no longer exists;
 * - `pluginInactive`: its content belongs to a plugin that is not running
 *   (ADR 0044): its path still exists, kept for when the plugin runs again;
 * - `parentHidden`: its parent is hidden.
 */
export type MenuItemHiddenReason =
  | "unpublished"
  | "trashed"
  | "noRoute"
  | "noArchive"
  | "collectionMissing"
  | "pluginInactive"
  | "parentHidden";

/** An item as the admin edits it, with what the site does with it now. */
export interface MenuItem {
  id: string;
  parent: string | null;
  /** As stored: empty takes `title`. */
  label: string;
  target: MenuTarget;
  /** The current title, name or label of what it points to; `null` for a custom URL. */
  title: string | null;
  /** The URL the site links to; `null` while hidden. */
  url: string | null;
  hidden: MenuItemHiddenReason | null;
}

export interface Menu extends MenuRecord {
  /** The locations the menu fills, those the active theme does not declare included. */
  locations: string[];
  items: MenuItem[];
}

/** A menu as templates get it: only what shows, nested, with the tags of the page cache. */
export interface RenderedMenu {
  id: string;
  name: string;
  items: RenderedMenuItem[];
  /**
   * `menu:<id>`, and the tag of every item's target, hidden ones included,
   * since publishing one shows it: `entry:<id>`, `term:<id>`,
   * `collection:<slug>` (ADR 0028, ADR 0031).
   */
  tags: string[];
}

export interface RenderedMenuItem {
  label: string;
  url: string;
  children: RenderedMenuItem[];
}

export type DeleteMenuResult =
  | { status: "needsConfirmation"; locations: string[] }
  | { status: "deleted"; locations: string[] };

export interface MenusServiceOptions {
  database: Database;
  registry: SchemaRegistry;
  /** Roles and capabilities (ADR 0009). Default: the built-in roles. */
  capabilities?: CapabilityRegistry | undefined;
  /**
   * Told after a change is committed (`menus:changed`), with the cache tags
   * it invalidates: `menu:<id>` for a menu's own changes,
   * `menu-location:<name>` for an assignment (ADR 0028).
   */
  changes?: ChangeEvents | undefined;
  now?: (() => Date) | undefined;
}

/**
 * Menus (ADR 0031). Every read and write for the admin needs `menus:manage`;
 * `forLocation`, for rendering, needs nothing and returns only what shows.
 */
/**
 * Options of `create` for the core's own callers, never the public API: a
 * menu's name is not unique, so the content pack's loader (ADR 0063) records
 * the new menu's id inside the transaction that creates it.
 */
export interface CreateMenuOptions extends AccessOptions {
  /** Runs inside the menu's transaction, after it is inserted; a throw undoes the menu. */
  inTransaction?: ((session: Session, menu: { readonly id: string }) => Promise<void>) | undefined;
}

export interface MenusService {
  list(options: AccessOptions): Promise<MenuSummary[]>;
  get(id: string, options: AccessOptions): Promise<Menu>;
  create(input: CreateMenuInput, options: CreateMenuOptions): Promise<Menu>;
  /**
   * Saves the name and every item, replacing the stored ones, if the menu is
   * still at `expectedVersion` (else `stale_version`). New items get an id:
   * `keys` maps each client key to it.
   */
  update(
    id: string,
    input: UpdateMenuInput,
    options: AccessOptions,
  ): Promise<{ menu: Menu; keys: Record<string, string> }>;
  /** A menu assigned to locations needs `confirm`; they are left without a menu. */
  delete(
    id: string,
    options: AccessOptions & { confirm?: boolean | undefined },
  ): Promise<DeleteMenuResult>;
  locations(options: AccessOptions): Promise<MenuLocationRecord[]>;
  /**
   * Assigns menus to locations by name, or empties one with `null`, in one
   * transaction. Other locations keep their menus.
   */
  setLocations(changes: Record<string, string | null>, options: AccessOptions): Promise<void>;
  /** The menu of a location, for templates; `null` when none is assigned. */
  forLocation(location: string): Promise<RenderedMenu | null>;
}

const targetOf = (item: MenuItemRecord): MenuTarget => {
  switch (item.kind) {
    case "entry":
      return { kind: "entry", entryId: item.entryId ?? "" };
    case "term":
      return { kind: "term", termId: item.termId ?? "" };
    case "archive":
      return { kind: "archive", collection: item.collection ?? "" };
    default:
      return { kind: "url", url: item.url ?? "" };
  }
};

const sameTarget = (a: MenuTarget, b: MenuTarget) => JSON.stringify(a) === JSON.stringify(b);

export function createMenusService(options: MenusServiceOptions): MenusService {
  const { database, registry } = options;
  const now = options.now ?? (() => new Date());
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const requireManage = (actor: Actor) =>
    capabilities.require(actor, "menus:manage", "manage menus");

  function committed(tags: string[]): void {
    options.changes?.emit("menus:changed", { tags });
  }

  async function load(session: Session, id: string): Promise<MenuRecord> {
    const menu = await getMenu(session, id);
    if (menu === null) throw new NotFoundError(`Menu not found: "${id}"`);
    return menu;
  }

  /** The titles of the entries items point to: their `slugSource` value, else their slug. */
  async function entryTitles(
    session: Session,
    targets: readonly MenuItemTarget[],
  ): Promise<Map<string, string>> {
    const byCollection = new Map<string, string[]>();
    for (const { entryId, entry } of targets) {
      if (entryId === null || entry === null) continue;
      byCollection.set(entry.collection, [...(byCollection.get(entry.collection) ?? []), entryId]);
    }
    const titles = new Map<string, string>();
    for (const [slug, ids] of byCollection) {
      const registered = registry.collections.get(slug);
      if (registered === undefined) continue;
      const field = resolveSlugSource(registered.collection);
      const { items } = await registered.repository.list(session, {
        ids,
        trashed: "include",
        limit: ids.length,
      });
      for (const { record, values } of items) {
        const value = field === null ? undefined : values[field];
        titles.set(
          record.id,
          typeof value === "string" && value.trim() !== "" ? value : record.slug,
        );
      }
    }
    return titles;
  }

  async function itemsOf(session: Session, menuId: string): Promise<MenuItem[]> {
    const targets = await menuItemTargets(session, menuId);
    const titles = await entryTitles(session, targets);
    const items = targets.map((target): MenuItem => {
      const base = {
        id: target.id,
        parent: target.parentId,
        label: target.label,
        target: targetOf(target),
      };
      switch (target.kind) {
        case "entry":
          return {
            ...base,
            title: titles.get(target.entryId ?? "") ?? null,
            url: target.path,
            hidden: target.entry?.trashed
              ? "trashed"
              : target.path === null
                ? "unpublished"
                : !registry.isServed("collection", target.entry?.collection ?? "")
                  ? "pluginInactive"
                  : null,
          };
        case "term":
          return {
            ...base,
            title: target.term?.name ?? null,
            url: target.path,
            hidden:
              target.path === null
                ? "noRoute"
                : !registry.isServed("taxonomy", target.term?.taxonomy ?? "")
                  ? "pluginInactive"
                  : null,
          };
        case "archive": {
          const collection = registry.collections.get(target.collection ?? "")?.collection;
          return {
            ...base,
            title: collection?.labels.plural ?? target.collection,
            url: target.path,
            hidden:
              collection === undefined || !target.collectionExists
                ? "collectionMissing"
                : target.path === null
                  ? "noArchive"
                  : !registry.isServed("collection", collection.slug)
                    ? "pluginInactive"
                    : null,
          };
        }
        default:
          return { ...base, title: null, url: target.url, hidden: null };
      }
    });
    // A hidden parent hides its children.
    const hidden = new Set(items.filter((item) => item.hidden !== null).map((item) => item.id));
    return items.map((item) =>
      item.hidden === null && item.parent !== null && hidden.has(item.parent)
        ? { ...item, url: null, hidden: "parentHidden" }
        : { ...item, url: item.hidden === null ? item.url : null },
    );
  }

  async function view(session: Session, menu: MenuRecord): Promise<Menu> {
    const locations = (await listMenuLocations(session))
      .filter((assignment) => assignment.menuId === menu.id)
      .map((assignment) => assignment.location);
    return { ...menu, locations, items: await itemsOf(session, menu.id) };
  }

  /**
   * The items to store, checked against the menu as it is: ids of this menu
   * only, targets that exist. An item kept with the same target is not
   * checked again, so a menu with a hidden item can still be saved.
   */
  async function itemsToStore(
    session: Session,
    items: ReturnType<typeof UpdateMenuInputSchema.parse>["items"],
    stored: readonly MenuItemRecord[],
  ): Promise<{ records: MenuItemRecord[]; keys: Record<string, string> }> {
    const storedById = new Map(stored.map((item) => [item.id, item]));
    const keys: Record<string, string> = {};
    const issues: ValidationIssue[] = [];
    for (const [i, item] of items.entries()) {
      if (item.id !== undefined && !storedById.has(item.id)) {
        issues.push({
          path: ["items", i, "id"],
          message: `Not an item of this menu: "${item.id}"`,
          code: "not_found",
        });
      }
      if (item.key !== undefined) keys[item.key] = uuidv7();
    }
    const idOf = (ref: string) => keys[ref] ?? ref;
    for (const [i, item] of items.entries()) {
      const kept = item.id === undefined ? undefined : storedById.get(item.id);
      if (kept !== undefined && sameTarget(targetOf(kept), item.target)) continue;
      const missing = await missingTarget(session, item.target);
      if (missing !== null) {
        issues.push({
          path: ["items", i, "target", missing.field],
          message: missing.message,
          code: "not_found",
        });
      }
    }
    if (issues.length > 0) throw new ValidationError(issues);
    const records = items.map(
      (item): MenuItemRecord => ({
        id: idOf(item.id ?? item.key ?? ""),
        parentId: item.parent === null ? null : idOf(item.parent),
        kind: item.target.kind,
        label: item.label,
        entryId: item.target.kind === "entry" ? item.target.entryId : null,
        termId: item.target.kind === "term" ? item.target.termId : null,
        collection: item.target.kind === "archive" ? item.target.collection : null,
        url: item.target.kind === "url" ? item.target.url : null,
      }),
    );
    return { records, keys };
  }

  async function missingTarget(
    session: Session,
    target: MenuTarget,
  ): Promise<{ field: string; message: string } | null> {
    switch (target.kind) {
      case "entry":
        return (await entryRecord(session, target.entryId)) === null
          ? { field: "entryId", message: `Entry not found: "${target.entryId}"` }
          : null;
      case "term":
        return (await getTerm(session, target.termId)) === null
          ? { field: "termId", message: `Term not found: "${target.termId}"` }
          : null;
      case "archive":
        return registry.collections.get(target.collection)?.collection.archive === true
          ? null
          : {
              field: "collection",
              message: `"${target.collection}" is not a collection with an archive`,
            };
      default:
        return null;
    }
  }

  return {
    async list({ actor }) {
      requireManage(actor);
      return listMenus(sessionOf(database));
    },

    async get(id, { actor }) {
      requireManage(actor);
      const session = sessionOf(database);
      return view(session, await load(session, id));
    },

    async create(rawInput, { actor, inTransaction }) {
      requireManage(actor);
      const input = parse(CreateMenuInputSchema, rawInput);
      const menu = await transaction(database, async (session) => {
        const { defaultLocale } = await readLocaleSettings(session);
        const menu = await insertMenu(
          session,
          { name: input.name, locale: defaultLocale },
          now().toISOString(),
        );
        const { records } = await itemsToStore(session, input.items, []);
        await replaceMenuItems(session, menu.id, records);
        await inTransaction?.(session, menu);
        return menu;
      });
      committed([`menu:${menu.id}`]);
      return view(sessionOf(database), menu);
    },

    async update(id, rawInput, { actor }) {
      requireManage(actor);
      const input = parse(UpdateMenuInputSchema, rawInput);
      const result = await transaction(database, async (session) => {
        const current = await load(session, id);
        if (current.version !== input.expectedVersion) {
          throw staleVersion(
            `The menu was changed by someone else: version ${current.version}, expected ${input.expectedVersion}`,
            current.version,
          );
        }
        const { records, keys } = await itemsToStore(
          session,
          input.items,
          await listMenuItems(session, id),
        );
        const menu = await updateMenu(
          session,
          id,
          input.name,
          input.expectedVersion,
          now().toISOString(),
        );
        if (menu === null) {
          throw staleVersion("The menu was changed by someone else", null);
        }
        await replaceMenuItems(session, id, records);
        return { menu, keys };
      });
      committed([`menu:${id}`]);
      return { menu: await view(sessionOf(database), result.menu), keys: result.keys };
    },

    async delete(id, { actor, confirm }) {
      requireManage(actor);
      const result = await transaction(database, async (session): Promise<DeleteMenuResult> => {
        await load(session, id);
        const locations = (await listMenuLocations(session))
          .filter((assignment) => assignment.menuId === id)
          .map((assignment) => assignment.location);
        if (locations.length > 0 && confirm !== true) {
          return { status: "needsConfirmation", locations };
        }
        await deleteMenu(session, id);
        return { status: "deleted", locations };
      });
      if (result.status === "deleted") {
        committed([`menu:${id}`, ...result.locations.map((name) => `menu-location:${name}`)]);
      }
      return result;
    },

    async locations({ actor }) {
      requireManage(actor);
      return listMenuLocations(sessionOf(database));
    },

    async setLocations(changes, { actor }) {
      requireManage(actor);
      const issues: ValidationIssue[] = [];
      for (const location of Object.keys(changes)) {
        if (!MenuLocationNameSchema.safeParse(location).success) {
          issues.push({ path: [location], message: `Not a location name: "${location}"` });
        }
      }
      if (issues.length > 0) throw new ValidationError(issues);
      await transaction(database, async (session) => {
        for (const [location, menuId] of Object.entries(changes)) {
          if (menuId !== null && (await getMenu(session, menuId)) === null) {
            issues.push({
              path: [location],
              message: `Menu not found: "${menuId}"`,
              code: "not_found",
            });
          }
        }
        if (issues.length > 0) throw new ValidationError(issues);
        for (const [location, menuId] of Object.entries(changes)) {
          await setMenuLocation(session, location, menuId);
        }
      });
      committed(Object.keys(changes).map((location) => `menu-location:${location}`));
    },

    async forLocation(location) {
      const session = sessionOf(database);
      const assignment = (await listMenuLocations(session)).find((a) => a.location === location);
      if (assignment === undefined) return null;
      const menu = await getMenu(session, assignment.menuId);
      if (menu === null) return null;
      const items = await itemsOf(session, menu.id);
      const tags = new Set([`menu:${menu.id}`, `menu-location:${location}`]);
      for (const { target } of items) {
        if (target.kind === "entry") tags.add(`entry:${target.entryId}`);
        if (target.kind === "term") tags.add(`term:${target.termId}`);
        if (target.kind === "archive") tags.add(`collection:${target.collection}`);
      }
      const shown = (item: MenuItem): RenderedMenuItem => ({
        label: item.label !== "" ? item.label : (item.title ?? ""),
        url: item.url ?? "",
        children: [],
      });
      const top: RenderedMenuItem[] = [];
      const byId = new Map<string, RenderedMenuItem>();
      for (const item of items) {
        if (item.hidden !== null) continue;
        const rendered = shown(item);
        byId.set(item.id, rendered);
        if (item.parent === null) top.push(rendered);
      }
      for (const item of items) {
        if (item.hidden !== null || item.parent === null) continue;
        const rendered = byId.get(item.id);
        if (rendered !== undefined) byId.get(item.parent)?.children.push(rendered);
      }
      return { id: menu.id, name: menu.name, items: top, tags: [...tags] };
    },
  };
}
