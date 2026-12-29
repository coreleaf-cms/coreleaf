# 0044. Installing, updating and rolling back plugins and themes

- Status: Accepted
- Date: 2026-12-13
- Amended: 2026-12-13 (the owner's review of the details)

## Context

WordPress installs plugins from the admin with no terminal, which CoreLeaf keeps. It has three known failures:

- updates that break the site with no way back;
- restores that bring back the whole database and lose newer content;
- file uploads that cannot be turned off where the deployment is immutable (`DISALLOW_FILE_MODS`).

Phase 3 gave themes a static manifest so that an upload is validated before any code runs (ADR 0026). ES modules cannot be unloaded from a running Node process.

## Decision

### Upload

- A theme or a plugin is uploaded as a zip and validated from its static manifest **before any code runs**. These are refused, each with a test:
  - path traversal;
  - absolute paths;
  - symlinks pointing out of the package;
  - files over the size limits;
  - an invalid manifest;
  - an incompatible `engines.cms`;
  - for plugins, admin modules that bring their own copy of a shared library (ADR 0037).
- Uploads need the capability `plugins:install`, admin only.
- `cms.config.ts` can disable them: `plugins: { allowUploads: false }`. The admin then hides the upload and the API refuses it, as with WordPress's `DISALLOW_FILE_MODS`.
- The install screen states the permissions in plain words, and says: "Install only plugins from sources you trust". In-process code has full access to Node (ADR 0004).

### Versions without a restart

- Each version is installed in its own folder, `<dataDir>/plugins/<name>/<version>/` (and the same for themes).
- Activating another version imports the new path: no restart.
- The previous module stays in memory until the process restarts. Settings → System says "restart recommended".
- **Retention:** the active version and the **two previous ones** are kept. Installing a new version deletes the older ones and their snapshots, and the log records it. The admin offers "Delete previous versions", with confirmation.

### Update and rollback, scoped to the plugin

- Data snapshots follow the retention of their version.
- Before an update, a snapshot of **only what belongs to the plugin**: its tables (ADR 0035), its settings and secrets (ADR 0039), and its migration history.
- A rollback activates the previous version's folder and restores that snapshot. It **never restores the whole database**, which would lose content created after the update. A test checks that content created after an update survives its rollback.
- If the plugin defines collections, their definition changes go through the usual plan (ADR 0017). The rollback shows them in its dry run before applying them.

## Amendment (2026-12-15, the plan of phase 4 task 4)

The owner approved the plan of task 4 with these decisions:

- **Reading the zip.** `yauzl` (one copy in the lockfile, checked by `scripts/check-boundaries.ts`), with `validateEntrySizes` on; the core also counts the bytes it really inflates, for the limits and the zip-bomb ratio. Limits: 50 MB uploaded (compressed, checked on the body before disk), 50 MB extracted, 20 MB per file, 2 000 entries, and a file may grow at most 100 times its compressed size past 1 MB. Free disk space is checked before extracting; `<dataDir>/tmp` is emptied on a failure and at boot.
- **Entries.** Only regular files and folders, by their mode bits: symlinks, devices, FIFOs and sockets are refused, as are encrypted entries. Names are refused with a backslash, a NUL, an absolute path or drive letter, a `.`, `..` or empty component, and when two names are equal without case or in NFC (`A.js` and `a.js` break on macOS). One code per case, each with a test.
- **What an uploaded package imports.** It has no `node_modules`. Its server code imports by name only `SERVER_SHARED_IMPORTS` (`@coreleaf/plugin-kit`, `preact`, `preact/hooks`, `preact/jsx-runtime`, `zod`; their versions go with `engines.cms`), Node's modules and its own files; everything else is bundled. The shared names are the core's own instances, given by a synchronous module hook (`module.registerHooks`) limited to `<dataDir>/plugins/` and `<dataDir>/themes/`: two copies of Preact break a block's hooks in the core's render, and two of Zod break the core's checks of a plugin's schemas (`instanceof`). Themes follow the same rule. `cms check --upload`, or a folder without `node_modules`, checks it.
- **`cms.config.ts` against uploads.** An upload of a package that `plugins.packages` (or `themes`) declares is refused: the deployment owns it. When the config later declares a package that was uploaded, the config wins; the uploaded versions stay, inactive, with a notice in System, and its data is untouched.
- **Versions are immutable,** by the hash of their files: the same files uploaded again answer "already installed"; other files under the same version are refused.
- **An update** imports the new module first, without a context, and checks it against `plugin.json`; then the snapshot, the old version deactivated, the tables applied, the new version activated and the page cache emptied. If the tables or the activation fail, the new version is deactivated, the snapshot restored and the old version, still in memory, activated again, with a notice in System. One lock per plugin: a second upload or update of the same plugin meanwhile answers 409. New permissions are approved by confirming the update's dialog, which lists them; an update that comes by deployment waits for their approval while the old version keeps running.
- **A rollback never deletes data silently.** If the update applied no table steps, it only activates the previous folder. If it did, its dry run counts, per table, the rows written since the update that the restore loses, and asks to confirm with that number ("12 records created since the update will be lost").
- **Retention** never deletes the version a rollback in progress points to, nor the one still in memory waiting for a restart.

## Amendment (2026-12-20, phase 4 task 6): test fixtures uploaded as zips

The exit test needs a plugin that reaches the site the way a third party's does: as a zip. The bundled plugins cannot be uploaded, updated or rolled back.

- **Test fixtures live in `fixtures/*`,** workspace packages so they are built, typechecked, linted and tested like any other; private, and no package depends on one (`scripts/check-boundaries.ts`). Their source imports only what an upload may; the zip's check is still the real barrier.
- **A fixture's manifests are static, one per version,** in the repository: the test uploads what an author would write, never a generated manifest.
- **Packed in the job, deterministically** (`scripts/pack-plugin.ts`: entries sorted, a fixed date and mode): the same build gives the same zip, and so the same version hash. Zips are never kept in the repository. A command for authors (`cli plugin pack`) is phase 7's.
- **`cli check` reads a zip** as the admin reads an upload (`extractPackageZip`, with all its limits), then checks it as an upload, and prints its files' hash: CI checks the zips themselves, not the folders they came from.

## Consequences

- An update can be undone in one action without losing the site's newer content.
- Immutable deployments can forbid uploads and still use plugins listed in `cms.config.ts`.
- Memory grows with each version activated without a restart, until the next restart.

## Amendment (2026-12-15, step 4b: uploads)

- **Where versions live.** `<dataDir>/plugins/<name>/<version>/` and `<dataDir>/themes/<name>/<version>/`, with `<version>.json` beside each folder (its files' hash and when it was uploaded). A folder without its record is an interrupted upload: it is not a version, and the next upload of that version replaces it. A zip is written to `<dataDir>/tmp/packages` while it is read, and removed after.
- **Who may upload.** The capability `plugins:install` (admin only) and `plugins.allowUploads`, which covers themes too. The permission is checked before the body is read. The themes' route is kept out of the SDK's `api` (`themeUploadsApi`), like `pluginsApi`, so the admin's first screen does not load it.
- **Which version the site uses.** An installed plugin, the version it was installed with; a plugin not installed, the newest uploaded. An uploaded theme never activated uses the newest uploaded; once activated, the version it is fixed to (step 4f). An upload of a plugin already installed only keeps the new version: updating it is step 4c.
- **The config wins.** A package `cms.config.ts` (or the core) declares cannot be uploaded; when the config later declares an uploaded name, the site uses the config's, keeps the uploaded versions unused with their data, and records the site notice `package_upload_ignored`.
- **Shared imports at run time.** A synchronous `module.registerHooks` hook, registered at boot and limited to modules under `<dataDir>/plugins` and `<dataDir>/themes` (also by their real paths), resolves each name of `SERVER_SHARED_IMPORTS` to the URL the server itself resolves, so both use one instance; Node's modules and the package's own files resolve as usual; any other bare name is refused with "bundle it", so a `node_modules` above the data directory is never used. Vitest's module runner does not go through Node's hooks: the identity test runs in a Node process of its own, and Playwright runs an uploaded plugin in the real server.
- **Settings without a restart.** The settings registry takes a package's settings when it is uploaded (`define`), replacing only that package's.
- **The admin.** Plugins and Appearance upload a zip; after a plugin's upload, a dialog shows its permissions in words and the trust warning (its admin code runs with the administrator's session), and installs it or not. Nothing of the package runs until it is activated.

## Amendment (2026-12-15, step 4c: updates without a restart)

- **Only uploaded plugins update from the admin.** `POST /api/plugins/update` moves a plugin uploaded from the admin to another uploaded version. A plugin of `cms.config.ts` or a bundled one is the deployment's: it is refused (409), and its update arrives at a restart.
- **One step for the administrator.** Without `confirm`, a dry run: the permissions the new version adds or widens (in words, with their scope as the new version declares them) and the steps of its tables. Confirming approves those permissions and those steps.
- **The order, for a running plugin.** (a) The new module is imported without a context and checked against its `plugin.json`; one that fails changes nothing, and the current version keeps running. (b–d) The current version stops (`deactivate`), and its tables change; `applyPluginTables` copies them first whenever they have steps, in the same transaction. (e) The new version starts, with its context and `activate`. (f) The page cache empties. When (d) or (e) fails: the new version stops, the copy is restored (or, without steps, the previous declaration is recorded again), the previous version, still in memory, runs again with the approvals it had, and System shows `plugin_update_failed`. One lock per plugin: a second upload or update meanwhile answers 409.
- **A plugin that is not running** moves to the new version at once; its tables change when it is activated.
- **Restart recommended.** ES modules are not unloaded: once a module was imported in the process, its update leaves the previous one in memory. System shows `restart_recommended` until the next boot, which clears what updates said.
- **A deployment that asks for more.** At a restart, a version of `cms.config.ts` that declares permissions not approved does not load: the plugin stays active and waits, with its reason; approving its permissions starts it. The previous version cannot keep running meanwhile, because the deployment replaced its code; an uploaded plugin never meets this case, since the site keeps using its installed version until it is updated here.

## Amendment (2026-12-15, step 4d: rollback and retention)

- **What a rollback returns to.** The last update of each uploaded plugin is stored (`internal.pluginUpdates`: its origin and its target), so a rollback survives a restart. It is offered while the plugin uses that target and the origin is still kept; it returns there, and is then forgotten: an update again asks again. A rollback narrows the approved permissions back to what the previous version declares.
- **How its tables go back.** When the newest change of the plugin's tables is the update's migration, from the origin to the version in use, with its copy, the copy is restored: its dry run counts, per table, the rows whose primary key is not in the copy (all the rows of a table the copy lacks). Changes made since to rows the copy holds are lost too, and are not counted. Otherwise, the tables follow the previous declaration through the usual plan, which copies them first when it has steps and shows the destructive ones with their counts; without steps, only the previous folder is used. A plugin that is not running gets that plan when it is activated. The site's content is never touched; a test checks that an entry created after an update survives its rollback.
- **When a rollback fails.** The previous module is imported and checked first; one that fails changes nothing. After the switch, a failure leaves the plugin deactivated with its reason, and System says so: the restored tables match the previous version, which an admin can activate again. The update's tables are not brought back.
- **Retention.** After each update, of the uploaded versions older than the one in use, the newest two are kept; never the last update's origin, nor a version whose module this process imported (it stays in memory until a restart); never a version newer than the one in use. A deleted version's table copies go with it, and the log says so. "Delete previous versions" deletes every older version but those in memory, after a dry run that lists them and says when the rollback goes with them.

## Amendment (2026-12-15, step 4d: plugins' content types)

- **Declared in `plugin.json`:** `collections`, `taxonomies` and `singletons`, with the contracts of `cms.config.ts`, read without running code. Today those contracts are plain data: nothing in them exists only in code. They need `content:define` (ADR 0034).
- **Stored with their owner.** The three definition tables take the source `plugin` and an `owner` column: the package name, not the segment, with no foreign key to `cms_plugins`, so it outlives an uninstall. A check holds `source = 'plugin'` exactly when `owner` is set. SQLite rebuilds the three tables, with foreign keys off and `PRAGMA foreign_key_check` after; a test migrates a site with entries, routes, terms and media through it, in both dialects.
- **Claimed at install.** Installing checks the slugs and claims them, before anything is created, so nothing takes them before the activation. A slug held by `cms.config.ts`, the admin, another plugin, or kept from a definition that left `cms.config.ts`, refuses the install. The other way round: the admin and the config files cannot create a slug a plugin holds, even inactive or uninstalled keeping its content; and a `cms.config.ts` that takes one refuses the boot, naming the slug, the plugin and what to do (a deployment error: two owners for one set of entries is worse than not starting).
- **Changed only by its plugin.** The admin shows a plugin's definitions read-only, naming the plugin.
- **Applied at activation, expand/contract.** Additive steps (new definitions, new fields, new taxonomies supported) run before the new code's `activate`, so it can use them. Steps that remove or change in place run only after `activate` succeeds, with the copy first and the confirmation the dialog already gave; the new code no longer uses what they remove. When `activate` fails, only additive steps exist to undo, so nothing from before is lost. A field that changes its type, or is renamed, is refused in a plugin's update: the way is a new field in one version and removing the old one in the next. At a boot, as in ADR 0007, additive steps apply on their own; destructive ones wait for a confirmation, and the plugin is not activated until then. The rollback of a version already active applies the plan from the current definitions to the previous ones, copying first and confirming with its numbers.
- **Served while its plugin runs.** A plugin that is not running keeps its definitions, its content and its routes in `cms_routes`, which still count for conflicts, so nothing takes `/products/shirt` meanwhile and a reactivation brings everything back without new redirects. The registry's `isServed` is the one predicate every public reader uses. Like the page cache and the redirect rules (ADR 0028), this state lives in each process's memory.
- **Uninstalled keeping the data:** its definitions stay detached with their owner, as the code definitions of ADR 0016: content kept, not served, routes dropped. Installing the same package again serves them again; another package cannot take their slugs. Slugs it claimed but never created are freed. Turning a detached definition into the admin's is future work.

- **Readers of the public site (added 2026-12-15).** Route resolution, the slug history, templates' queries, relations, the anonymous API and search, the sitemap, listings, public filters, redirect rules and menus each ask `isServed`, with one test each. A held path answers 404 and no redirect rule takes it; a rule that points to one is not applied. Those who edit content still read and edit a held collection's entries in the admin, which says the plugin is deactivated. Rich text links are hrefs, not references, so nothing more is needed there; the feed lists posts, which no plugin owns until task 5.

## Amendment (2026-12-15, step 4e: restoring deleted data)

- An uninstall that deletes a plugin's data keeps a copy of its tables first (ADR 0035). While that deletion is the last change of its tables and the plugin is installed again and not running, the copy is offered: installing it opens the dialog, and its item keeps a "Restore its data" action until the tables change again (its first activation creates empty ones) or the copy is deleted in System.
- The dry run counts the rows the copy holds, per table. Restoring drops the current tables, creates the copied declaration and puts the rows back; the next activation plans from it to the version in use, as any other change.
- Only the tables were copied: the plugin's settings and secrets, its queued jobs and its redirect rules, deleted with the data, do not come back, and the dialog says so. Its content types are never deleted (step 4d), so they need no copy.
- The route is `POST /api/plugins/restore-data`, a reserved name under `/api/plugins`.

## Amendment (2026-12-15, step 4f: versions of uploaded themes)

- **The version a theme uses.** An uploaded theme follows its newest upload until it is first activated: none of its code ran. Its first activation fixes it to the version it runs, stored in the internal setting `internal.themeVersions` with the version it came from. A later upload only keeps the new version, and a restart loads the fixed one.
- **Who runs uploaded code.** The rule is that running uploaded code the server does not run yet needs `plugins:install`: a theme is a module in the server's process with full access to Node, like a plugin. Updating, rolling back, and the first activation of an uploaded version that never ran need it; the last is checked in the effect of `theme.active`, so `PUT /api/settings` and a config import ask the same. Changing tokens, switching between the themes the deployment installs, and activating again an uploaded theme at its fixed version (code that already ran) need `theme:manage`, as before. Without `plugins:install`, Appearance shows those actions disabled with the reason, not hidden.
- **Update and roll back.** `POST /api/appearance/themes/update` (to a newer kept version) and `/rollback` (to the version the last update came from, or the newest older one kept when that is gone), each with a dry run: the entries whose named template that version does not offer (they keep their value and render with the hierarchy's, and get it back with a version that offers it), the menu locations it declares that no menu fills, and the stored token overrides it does not use (they are kept, and used again with a version that has them). The active theme's new version is loaded before anything changes: one that does not load leaves the site as it was. Then the page cache is emptied; the tokens stylesheet and the theme's files change URL with their hash, so the old URLs answer 404. A theme not active only changes the version it is fixed to, running nothing.
- **Memory.** As with plugins, the replaced module stays loaded until a restart: System shows `restart_recommended` for the theme, and `restartRequired` is set.
- **A fixed version that is gone or broken at boot.** The site falls back to the base theme with its notice, as before, and never runs another uploaded version in silence. System's notice offers "Return to x.y.z" when an older version is kept.
- **Retention.** The version in use and the two previous ones, after each update; "Delete previous versions" deletes the others on confirmation, saying when that ends the rollback. Never a version whose module is in memory, nor the rollback's target by retention.
- A theme the deployment installs is updated with the deployment: these routes refuse it with 409.

## Amendment (2026-12-22, ADR 0058, Liquid themes step 1g)

- **An uploaded theme is files, never code.** `cms check` refuses any script in a theme that is not an island's asset listed in `theme.json`, on upload or not: "a theme runs no code on the server". The check of server code above applies to plugins only.
- **Updates without a restart, and nothing in memory.** A theme's update or rollback compiles the other version's templates and swaps them; the previous version keeps no module in memory, so `restart_recommended` is no longer raised for a theme, `restartRequired` is false, and retention may delete any version but the one in use and the rollback's target.
- **A version that does not compile** is refused at update as before: the current version stays in use and nothing changes.
- The update, rollback and retention tests run with Liquid themes.

## Amendment (2026-12-23, ADR 0061): the site's own files share the server's copies

- The module hook covers the site's folder as well as `<dataDir>/plugins` and `themes`: `cms.config.ts` and the site's own themes and plugins get the server's copy of a shared name, and any other name is refused, with the same closed list.
- A package the site installed in a `node_modules` of its folder still resolves its other dependencies as Node does; a shared name still loads the server's copy.
- The hook never covers the CMS's own folder, nor a site's folder that holds it.
- It is registered before `cms.config.ts` is loaded, by the server and by the CLI.
