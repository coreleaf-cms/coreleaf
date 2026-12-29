# 0031. Menus

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-07 (the owner's review of the task 0 decisions)

## Context

Menus were assigned to phase 3 on 2026-12-04, because the render and themes need them. The architecture keeps menus outside `entries`, as their own model. WordPress stores menus as posts and their items as posts with meta, and an item that points to a page keeps a stale title and URL after the page changes.

## Decision

### Model

- `cms_menus (id, name, created_at, updated_at)`.
- `cms_menu_items (id, menu_id, parent_id, position, kind, label, entry_id, term_id, collection, url)`:
  - `kind`: `entry`, `term`, `archive` (a collection with `archive: true`) or `url`.
  - Real foreign keys to entries and terms. Deleting an entry for good, or a term, deletes the items that point to it, reported in its dry run; an entry in the trash only hides its items. The children of a deleted item move up one level, as with terms.
  - `label`: required for `url`; for the others, optional, the target's title or name when empty.
  - `url`: only for `kind: url`, through `cleanHref` (the rule of links: `http:`, `https:`, `mailto:`, `tel:`, a site path or an anchor), so `javascript:` is refused.
  - `parent_id`: one level of nesting (a parent cannot have a parent).
- `cms_menu_locations (location, menu_id)`: which menu fills each location the active theme declares in `theme.json` (`menuLocations`). Kept by name, so switching to a theme with the same location names keeps the assignments; locations the active theme does not declare are kept and ignored.
- Migrations on SQLite and Postgres (core tables, drizzle-kit, ADR 0007). Menus are content, not configuration: they are not written by the config export, and neither are the location assignments, which point to content ids.

### Behaviour

- An item that points to an entry follows its current route, and is hidden while the entry has none (unpublished or trashed); it reappears when the entry is published again. Terms and archives follow their routes the same way.
- A core service with `menus:manage` (ADR 0030) for every write; reading menus for rendering needs no capability and returns only visible items.
- API routes in `@coreleaf/sdk` under `/api/menus` and `/api/menu-locations`.
- Templates get a menu with the query `menu(location)` (ADR 0027): items with label, URL and children, in order.
- The admin's Appearance → Menus: create, rename and delete menus; add, edit, move up and down, nest one level and remove items, with buttons (no drag and drop, as in phase 2); assign menus to locations.

### Cache

Every write to a menu or its locations emits a change event after the commit with the menu's tag (ADR 0028). An entry or term that changes route already invalidates its own tag, and pages showing a menu that points to it carry that tag too.

## Consequences

- Menu items never go stale when a page is renamed or moved.
- One level of nesting covers header and footer menus; mega menus wait for a real case.
- Menus are not moved between environments by the config files, like other content.

## Amendment: the plan of task 3 (2026-12-08)

The owner approved the plan of task 3 with these decisions.

### Model

- `cms_menus` also has `locale` (the site's language when created, moved with the content when the site changes its language, so phase 6 needs no data migration) and `version` (optimistic concurrency, ADR 0008).
- `cms_menu_items.position` orders the whole menu, children included. The children of a deleted item move up because `parent_id` is set to `null` (one level of nesting).
- Limits in `@coreleaf/schema`: 200 items per menu, 120 characters for a menu's name and an item's label, 2048 for a custom URL. They apply even to someone allowed to edit menus.

### Saving

- `PUT /api/menus/:id` saves the whole menu: `{ name, items, expectedVersion }`. The admin edits, then saves, with the unsaved-changes guard.
- An item already in the menu keeps its `id`. A new one carries a `key` chosen by the client, and the server gives it an id; the response returns the tree with the final ids.
- An `id` that does not belong to the menu is a field error, and so is a `parent` that is not in the payload.
- A stale version is the same 409 `stale_version` as for entries. The admin offers to reload or discard; menus need no merge.

### Visibility

- An item is hidden while its target has no route: an entry in draft or in the trash, an archive whose collection no longer has `archive: true` or no longer exists.
- If a parent is hidden, its children are hidden too.
- The admin shows every hidden item with "Hidden" and the reason.

### Tags

`forLocation` returns `menu:<id>` and the tags of each shown target:

- `entry:<id>` or `term:<id>` per item;
- `collection:<slug>` for archives.

Publishing, unpublishing or renaming an entry therefore invalidates the pages whose menu shows it (task 5). `onCommitted(menuId)` covers only changes to the menu itself.

### Deleting

- **An entry deleted for good** needs `confirm` only when something depends on it: menu items, or the front page or posts page setting. Without dependents it is deleted as before. The admin's existing deletion dialog shows the dry run.
- **A term deleted** has its menu items counted in its dry run.
- **A menu assigned to locations** lists them in its dry run, and needs `confirm`.

### Locations

- Assigning menus to locations needs `menus:manage`.
- An assignment to a location the active theme does not declare is kept and not used.
- The activation summary of Appearance counts the locations the new theme leaves without a menu.

### Precisions of step 3-2 (2026-12-08)

- `onCommitted` receives the tags a change invalidates, not only the menu's id:
  - `menu:<id>` for the menu's own changes;
  - `menu-location:<name>` for an assignment, since a page rendered while a location was empty carries no menu tag;
  - deleting a menu emits both.
- `forLocation` returns the tags of hidden items' targets too. A page must be dropped when one of them is published, and it shows on the page only then.
- Assignments are saved together: `PUT /api/menu-locations` with `{ assignments: { <location>: <menuId> | null } }`, in one transaction. A location not named keeps its menu.
- Deleting a menu that fills locations answers 409 `conflict` with `details.locations`, as deleting a term in use does.
