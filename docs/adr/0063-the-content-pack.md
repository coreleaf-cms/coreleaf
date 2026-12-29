# 0063. The content pack

- Status: Accepted
- Date: 2026-12-28

## Context

A new site made from a starter should show its theme with content in it: posts, pages, a menu, images. That content has to reach the database the way an editor's does, so it is valid, versioned and indexed like any other. The same need comes back with every starter, and later with importing a site from elsewhere, so the format is a contract, not a starter's private detail.

## Decision

### Where it lives

- **In a starter:** a pack is a folder with one `content.<locale>.json` per language, such as `content.en.json` and `content.es.json`, sharing one `media/` folder. `content.en.json` is required. A starter may hold several packs (variants) under `content/<name>/`.
- **In a site created from it:** `create-coreleaf` asks only for the folder and the starter, so it does not know the site's language yet. It resolves the variant and copies that pack whole into the site's `content/`: every `content.<locale>.json` and the media they name.
- **Which file loads** is chosen by the loader, once the installer has set the site's default language: `content.<default locale>.json`, or `content.en.json` when there is none for it.

### The format

`content.<locale>.json` is validated by a closed Zod schema in `@coreleaf/schema`. Its JSON Schema ships inside the `coreleaf` package, where `$schema` points (ADR 0062).

```json
{
  "$schema": "./node_modules/coreleaf/schemas/content-pack.schema.json",
  "version": 1,
  "locale": "en",
  "media": [{ "file": "media/harbor.jpg", "alt": "Boats in a harbor at dawn" }],
  "terms": [{ "taxonomy": "categories", "slug": "travel", "name": "Travel", "parent": null }],
  "entries": [
    {
      "collection": "posts",
      "slug": "hello",
      "status": "published",
      "publishedAt": "2026-01-05T10:00:00Z",
      "parent": null,
      "fields": {
        "title": "Hello",
        "cover": { "file": "media/harbor.jpg" },
        "related": [{ "collection": "posts", "slug": "second" }],
        "body": { "type": "doc", "content": [] }
      },
      "terms": { "categories": ["travel"] }
    }
  ],
  "menus": [
    {
      "location": "primary",
      "name": "Main menu",
      "items": [
        { "label": "About", "entry": { "collection": "pages", "slug": "about" } },
        {
          "label": "Topics",
          "archive": "posts",
          "children": [
            { "label": "", "term": { "taxonomy": "categories", "slug": "travel" } },
            { "label": "Elsewhere", "url": "https://example.org" }
          ]
        }
      ]
    }
  ],
  "singletons": [{ "singleton": "footer", "fields": {} }],
  "settings": { "reading.frontPage": { "collection": "pages", "slug": "home" } }
}
```

- **One language per file.** `locale` is written once, at the top. Entries carry none: they are created in the site's default language, and `alt`, `name` and `label` are plain text in it. A file whose `locale` is not the site's default loads anyway, in the default language: it is the closest the starter had.
- **`version: 1` and a closed schema.** An unknown key is an error. Its limits are part of it, broad but fixed, since adding one later would be a new version: a file of at most 5 MB, 1,000 entries, 500 terms, 200 media, 20 menus of the core's 200 items each, and 100 singletons. Any change, even an optional key, is a new version, since a CoreLeaf that knows only version 1 would refuse it. The loader reads every version it knows.
- **Identity:** an entry is its collection and its slug, unique within the file. The core's slugs are unique per collection and language among entries outside the trash, whatever the parent (`cms_entries_slug_uq`), so the same slug under two parents is refused already; version 1 states it.
- **References, never ids:**
  - a media file by its path, `{ "file": "media/harbor.jpg" }`;
  - an entry by `{ "collection", "slug" }`, for a page's `parent`, a relation field and a menu item;
  - a term by its taxonomy and slug.
- **Which value is a reference** follows the field's type in the collection's definition, never the value's shape: a media field's value is a file reference, a relation field's an entry reference. A group may have a subfield named `media` or `file`, and it stays text. Relations may be circular: the loader creates the entries first and fills their relations after.
- **Links to entries** are written `entry:<collection>/<slug>` and become the entry's URL on load, wherever a link is:
  - an internal link's `href` in rich text;
  - a block's `url` attrs, a group's included, such as a hero's button;
  - a theme setting of type `url`.
    A link to an entry that is neither in the file nor on the site is an error.
- **Rich text** is the editor's document (ADR 0002), with references in the same forms: an image node's `media` attr is `{ "file": … }` and its `alt` is text; a block's `media` attrs take `{ "file": … }`, read by the block's definition.
- **Blocks with a `load`** are outside version 1: the file is refused, naming the block's type and the entry that holds it. This leaves out a form, which reads its plugin's records, and also the map, which does not: a known limit for a future `business` starter.
- **Fields** follow the collection's definition, which lives in the starter's `cms.config.ts`, never in the pack.
- **A term** has a `name`, an optional `description` in plain text (at most 1,000 characters), which a theme may show on the term's page, and an optional `parent` in a hierarchical taxonomy.
- **`menus`**, one per location, with a `name`. An item points at one of the four targets of the core's menus (ADR 0031): `entry`, `term`, `archive` (a collection's slug) or `url`. Nesting is written with `children` inside an item, never with a reference to a parent: the order is the array's, and no key can be broken nor any cycle written. The depth is the core's: one level, so only a top-level item has `children`. The core's limits apply (200 items in a menu, nested ones included).
- **`singletons`** name theirs with `singleton`.
- **`settings` is a closed list, with the core's own keys:** `reading.frontPage`, `reading.postsPage`, `reading.perPage`, `site.tagline`, `site.logo`, `site.icon` (the last two by file), and the active theme's settings, `theme.settings.<theme>.<name>`. A page setting takes an entry reference; a theme setting follows its type, a `media` one by file and a `url` one as any link above. Never secrets, users nor plugins.
- **No credits in the pack.** The core's media have no credit field; a starter's credits go in its `CREDITS.md`.
- **`publishedAt`** may not be in the future, as for any entry: the core's entry input already takes it, with that check.
- **`file`** is a relative path that stays inside the pack's folder: no `..`, no absolute path, no symbolic link followed. Every file passes the limits and checks of an upload (size, type, image decoding).

### Loading

- **Only on an empty site,** with no entries (those in the trash included), media nor terms, **and only when asked.** The installer shows "Load the sample content", checked when the server was started by `cms dev` and unchecked otherwise, including when that cannot be told: whoever deploys a site starts there with an empty database, and must not publish the sample content by mistake. The first administrator becomes its author; a setting records that it ran, so it never runs twice.
- **Through the core's services,** as an editor's changes go: validation, revisions, routes, search labels, media variants. Never SQL. The loader always gives a slug; a service that returned another slug, to avoid a clash, fails the load.
- **The whole file is validated before anything is written:** an invalid file loads nothing.
- **One load at a time,** under a lease (`acquireLease`): two submissions of the installer or a double click on "Retry" never start two. While a load runs, what it creates does not make the site count as non-empty for itself.
- **The order:** media, then terms, then every entry as a draft; a second pass fills relations and links; then the entries are published, with their `publishedAt`, which checks the fields a published entry requires (a required relation, a circular one included, could not pass when the entry is created); then menus, singletons, settings and menu locations. Nobody sees a page half made.
- **It does not block the installer's answer:** processing images takes time. The admin shows "Loading sample content" and then the result.
- **Not configuration:** the setting that records the load and the load's log are never exported with the configuration.

### Undoing a load

A load that fails, or a process that dies halfway, is undone, so the site is empty again and the load can be retried. Only what the load made is removed, never anything a person made. The services keep their own transactions: the loader records what it is about to do in a log of its own, before doing it.

- **Before creating an element,** the log records its natural key, which the core already keeps unique: collection and slug in the default language for an entry (among entries outside the trash), taxonomy and slug for a term, the key of its original file for a media item. A menu has no such key (its name is not unique), so the menus service takes an option inside the core, not of the public API, that records the new menu's id in the log within the transaction that creates it.
- **When the service answers,** the log gets the element's id. The log also records the language the load used, since the default language may change before an undo.
- **Before writing a file,** the media service, through an option inside the core, records its storage key in the log: the original and each variant. The storage cannot list its keys, so a file not recorded before it is written could not be found again.
- **Before changing a singleton or a setting,** the log records its key, its value before and the value written. A menu location's assignment (`cms_menu_locations`, keyed by its location) is recorded the same way.
- **A clash:** a service that refuses a creation because its natural key is taken means a person made that element. It is marked as someone else's in the log and never removed, and the load fails.
- **Undoing**, in this order:
  1. settings and menu locations, then singletons: the value before comes back, only where the stored value is still the one the load wrote;
  2. menus;
  3. entries, deleted for good, without going through the trash: children before their parents, and relations between the load's entries, circular ones included, do not stop it;
  4. terms, children before their parents;
  5. media: the row, then each recorded file, unless a row of `cms_media` left after the load's are removed still uses it.
     An element with an id is found by its id; one without (the process died between creating it and recording its id) by its natural key, and removed if it exists. A recorded key that names nothing is skipped. Undoing twice does nothing the second time.
- **After a process dies,** the load is undone at the next start, before the server answers any request, so nobody can create anything with the same keys meanwhile. If undoing fails, the server starts anyway and System says so.
- **System** says the content did not load and why, with "Retry" and "Discard". "Retry" needs the site to be empty still: when a person has created something, it is disabled and says why. "Discard" removes the notice and the log, nothing else. The installer finishes either way.

### Who uses it

- `create-coreleaf`'s starters (the alpha).
- An importer may write packs, but version 1 does not promise to hold another system's content: it has no authors, for one. An importer that needs more adds a version.

## Consequences

- A starter is files: a `cms.config.ts`, a theme and its packs. It runs no code of its own.
- The pack is a public contract, documented in the reference: any change is a new `version`, never a change to version 1.
- Content loaded from a pack is the site's from then on: it has revisions and can be edited or deleted like any other.
- A site in another language than the starter's files gets the English content, in its own language's entries: it is sample content, meant to be replaced.
- A link to an entry becomes a fixed URL on load, as a link an editor writes does: if the entry's slug or the collection's permalink changes later, the link is not updated.
- Two services take an option inside the core for the loader: the log of files for media and the log of the new id for menus. Neither reaches the public API.
- A form or a map cannot be sample content until a later version.

## Tests it requires

- A site in Spanish, with and without `content.es.json`.
- A nested menu with the four targets.
- A process killed halfway through a load: the next start undoes it, and keeps what a person made.
- A process killed between creating an entry and recording its id: the entry is removed. Killed between recording and creating: nothing to remove, and no failure.
- A process killed right after a media item is created: neither its row nor its files are left.
- A failure after settings and singletons were written: they get their values before back.
- A person creates an entry with a slug of the pack while it loads: the load fails, is undone, and the person's entry stays.
- Undoing twice in a row does not fail.
- "Retry" with an entry a person created: nothing loads.
- A `file` with `..`, an absolute one and a symbolic link: refused before anything is written.
- An internal link to an entry that does not exist, and a form inside rich text: refused, naming where.
- A block's button linking to an entry of the pack: it gets the entry's URL.
- A group subfield named `media`, kept as text.
- Two published entries with a required relation to each other.
- Two loads at once: only one runs.
- An entry in the trash: the site is not empty.
- The default language changed between a crash and the next start: the load is still undone.
