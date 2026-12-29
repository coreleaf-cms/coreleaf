import type { MenuItemKind } from "@coreleaf/schema";
import { fromDatabaseValue, toDatabaseValue } from "./collections/values.ts";
import { isUuid } from "./entries/queries.ts";
import { type Executor, executorFor, type Session } from "./session.ts";
import { uuidv7 } from "./uuid.ts";

/** Menus, their items and their locations (ADR 0031). */

export interface MenuRecord {
  id: string;
  name: string;
  locale: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** A menu in a list: with its number of items and the locations it fills. */
export interface MenuSummary extends MenuRecord {
  items: number;
  locations: string[];
}

export interface MenuItemRecord {
  id: string;
  parentId: string | null;
  kind: MenuItemKind;
  label: string;
  entryId: string | null;
  termId: string | null;
  collection: string | null;
  url: string | null;
}

/** An item with what its target is now, to decide whether it shows and where it goes. */
export interface MenuItemTarget extends MenuItemRecord {
  /** The target's public path in the menu's locale; `null` when it has none. */
  path: string | null;
  /** For an entry: its collection, status and whether it is in the trash. */
  entry: { collection: string; status: string; trashed: boolean } | null;
  /** For a term: its taxonomy and name. */
  term: { taxonomy: string; name: string } | null;
  /** For an archive: whether the collection still exists. */
  collectionExists: boolean;
}

/** Where items of menus point to an entry or a term: what deleting it would remove. */
export interface MenuItemUsage {
  menuId: string;
  name: string;
  items: number;
}

interface MenuRow {
  id: unknown;
  name: string;
  locale: string;
  version: unknown;
  created_at: unknown;
  updated_at: unknown;
}

interface MenuItemRow {
  id: unknown;
  parent_id: unknown;
  kind: string;
  label: string;
  entry_id: unknown;
  term_id: unknown;
  collection: string | null;
  url: string | null;
}

const time = (ex: Executor, iso: string) => toDatabaseValue(ex.dialect, { kind: "timestamp" }, iso);
const readTime = (ex: Executor, value: unknown) =>
  fromDatabaseValue(ex.dialect, { kind: "timestamp" }, value) as string;
const idOrNull = (value: unknown) => (value === null ? null : String(value));

function toMenu(ex: Executor, row: MenuRow): MenuRecord {
  return {
    id: String(row.id),
    name: row.name,
    locale: row.locale,
    version: Number(row.version),
    createdAt: readTime(ex, row.created_at),
    updatedAt: readTime(ex, row.updated_at),
  };
}

function toItem(row: MenuItemRow): MenuItemRecord {
  return {
    id: String(row.id),
    parentId: idOrNull(row.parent_id),
    kind: row.kind as MenuItemKind,
    label: row.label,
    entryId: idOrNull(row.entry_id),
    termId: idOrNull(row.term_id),
    collection: row.collection,
    url: row.url,
  };
}

export async function insertMenu(
  session: Session,
  menu: { id?: string; name: string; locale: string },
  now = new Date().toISOString(),
): Promise<MenuRecord> {
  const ex = executorFor(session);
  const id = menu.id ?? uuidv7();
  await ex.run(
    "INSERT INTO cms_menus (id, name, locale, version, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
    [id, menu.name, menu.locale, time(ex, now), time(ex, now)],
  );
  return { id, name: menu.name, locale: menu.locale, version: 1, createdAt: now, updatedAt: now };
}

export async function getMenu(session: Session, id: string): Promise<MenuRecord | null> {
  if (!isUuid(id)) return null;
  const ex = executorFor(session);
  const [row] = await ex.all<MenuRow>("SELECT * FROM cms_menus WHERE id = ?", [id]);
  return row === undefined ? null : toMenu(ex, row);
}

/** Every menu by name, with its number of items and its locations. */
export async function listMenus(session: Session): Promise<MenuSummary[]> {
  const ex = executorFor(session);
  const rows = await ex.all<MenuRow & { items: unknown }>(
    "SELECT m.*, (SELECT COUNT(*) FROM cms_menu_items i WHERE i.menu_id = m.id) AS items FROM cms_menus m ORDER BY m.name, m.id",
  );
  const locations = await listMenuLocations(session);
  return rows.map((row) => ({
    ...toMenu(ex, row),
    items: Number(row.items),
    locations: locations.filter((l) => l.menuId === String(row.id)).map((l) => l.location),
  }));
}

/**
 * Renames a menu and increments its version, only if it is still at
 * `expectedVersion`. Returns the menu, or `null` when it changed since (or
 * does not exist).
 */
export async function updateMenu(
  session: Session,
  id: string,
  name: string,
  expectedVersion: number,
  now = new Date().toISOString(),
): Promise<MenuRecord | null> {
  if (!isUuid(id)) return null;
  const ex = executorFor(session);
  const changed = await ex.run(
    "UPDATE cms_menus SET name = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
    [name, time(ex, now), id, expectedVersion],
  );
  return changed === 0 ? null : getMenu(session, id);
}

/** Deletes a menu, its items and its locations. */
export async function deleteMenu(session: Session, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  return (await executorFor(session).run("DELETE FROM cms_menus WHERE id = ?", [id])) > 0;
}

/** A menu's items in order, children included. */
export async function listMenuItems(session: Session, menuId: string): Promise<MenuItemRecord[]> {
  if (!isUuid(menuId)) return [];
  const rows = await executorFor(session).all<MenuItemRow>(
    "SELECT id, parent_id, kind, label, entry_id, term_id, collection, url FROM cms_menu_items WHERE menu_id = ? ORDER BY position, id",
    [menuId],
  );
  return rows.map(toItem);
}

/**
 * Replaces a menu's items: their order is that of `items`. Items keep their
 * ids; a parent is written before its children. Run it in a transaction.
 */
export async function replaceMenuItems(
  session: Session,
  menuId: string,
  items: readonly MenuItemRecord[],
): Promise<void> {
  const ex = executorFor(session);
  await ex.run("DELETE FROM cms_menu_items WHERE menu_id = ?", [menuId]);
  const ordered = items.map((item, position) => ({ item, position }));
  ordered.sort((a, b) => Number(a.item.parentId !== null) - Number(b.item.parentId !== null));
  for (const { item, position } of ordered) {
    await ex.run(
      "INSERT INTO cms_menu_items (id, menu_id, parent_id, position, kind, label, entry_id, term_id, collection, url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        item.id,
        menuId,
        item.parentId,
        position,
        item.kind,
        item.label,
        item.entryId,
        item.termId,
        item.collection,
        item.url,
      ],
    );
  }
}

/**
 * A menu's items with what their targets are now: the route in the menu's
 * locale, the entry's status and trash, the term's name, whether an
 * archive's collection exists. One query.
 */
export async function menuItemTargets(session: Session, menuId: string): Promise<MenuItemTarget[]> {
  if (!isUuid(menuId)) return [];
  const rows = await executorFor(session).all<
    MenuItemRow & {
      path: string | null;
      entry_collection: string | null;
      entry_status: string | null;
      entry_deleted_at: unknown;
      term_taxonomy: string | null;
      term_name: string | null;
      collection_exists: unknown;
    }
  >(
    `SELECT i.id, i.parent_id, i.kind, i.label, i.entry_id, i.term_id, i.collection, i.url,
       r.path,
       e.collection AS entry_collection, e.status AS entry_status, e.deleted_at AS entry_deleted_at,
       t.taxonomy AS term_taxonomy, t.name AS term_name,
       CASE WHEN c.slug IS NULL THEN 0 ELSE 1 END AS collection_exists
     FROM cms_menu_items i
     JOIN cms_menus m ON m.id = i.menu_id
     LEFT JOIN cms_entries e ON e.id = i.entry_id
     LEFT JOIN cms_terms t ON t.id = i.term_id
     LEFT JOIN cms_collections c ON c.slug = i.collection
     LEFT JOIN cms_routes r ON r.locale = m.locale AND (
       (i.kind = 'entry' AND r.kind = 'entry' AND r.entry_id = i.entry_id)
       OR (i.kind = 'term' AND r.kind = 'term' AND r.term_id = i.term_id)
       OR (i.kind = 'archive' AND r.kind = 'archive' AND r.collection = i.collection))
     WHERE i.menu_id = ?
     ORDER BY i.position, i.id`,
    [menuId],
  );
  return rows.map((row) => ({
    ...toItem(row),
    path: row.path,
    entry:
      row.entry_collection === null
        ? null
        : {
            collection: row.entry_collection,
            status: row.entry_status ?? "",
            trashed: row.entry_deleted_at !== null,
          },
    term:
      row.term_taxonomy === null
        ? null
        : { taxonomy: row.term_taxonomy, name: row.term_name ?? "" },
    collectionExists: Number(row.collection_exists) === 1,
  }));
}

/** The menus whose items point to an entry or a term, with how many items. */
export async function menuItemUsage(
  session: Session,
  target: { entryId: string } | { termId: string },
): Promise<MenuItemUsage[]> {
  const [column, id] =
    "entryId" in target ? ["entry_id", target.entryId] : ["term_id", target.termId];
  if (!isUuid(id)) return [];
  const rows = await executorFor(session).all<{ id: unknown; name: string; items: unknown }>(
    `SELECT m.id, m.name, COUNT(*) AS items FROM cms_menu_items i JOIN cms_menus m ON m.id = i.menu_id WHERE i.${column} = ? GROUP BY m.id, m.name ORDER BY m.name, m.id`,
    [id],
  );
  return rows.map((row) => ({ menuId: String(row.id), name: row.name, items: Number(row.items) }));
}

export interface MenuLocationRecord {
  location: string;
  menuId: string;
}

/** Every assignment of a menu to a location, by location. */
export async function listMenuLocations(session: Session): Promise<MenuLocationRecord[]> {
  const rows = await executorFor(session).all<{ location: string; menu_id: unknown }>(
    "SELECT location, menu_id FROM cms_menu_locations ORDER BY location",
  );
  return rows.map((row) => ({ location: row.location, menuId: String(row.menu_id) }));
}

/** Assigns a menu to a location, or empties it with `null`. */
export async function setMenuLocation(
  session: Session,
  location: string,
  menuId: string | null,
): Promise<void> {
  const ex = executorFor(session);
  await ex.run("DELETE FROM cms_menu_locations WHERE location = ?", [location]);
  if (menuId !== null) {
    await ex.run("INSERT INTO cms_menu_locations (location, menu_id) VALUES (?, ?)", [
      location,
      menuId,
    ]);
  }
}
