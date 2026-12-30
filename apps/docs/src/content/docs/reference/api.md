---
title: "API routes"
description: "Every route of the admin's API, from its typed contract."
sidebar:
  order: 5
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`packages/sdk/src/api.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/sdk/src/api.ts), [`packages/sdk/src/routes`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/sdk/src/routes). Do not edit it: change the source and run it again.
:::

The admin's API, as `@coreleaf/sdk` declares it: the server implements each contract once, and the admin calls it through the typed client. It uses the admin's session; the public read API for headless sites comes in phase 6.

## `/api/appearance`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/appearance/settings` | The active theme's settings, as theme.json declares them, with their values |
| PUT | `/api/appearance/settings` | Change some of the active theme's settings, by name |
| GET | `/api/appearance/themes` | The themes the site has, the active one, and what stops the others |
| POST | `/api/appearance/themes/activate` | Activate a theme; without confirm, only say what changes (entries whose named template it lacks) |
| POST | `/api/appearance/themes/delete-versions` | Delete an uploaded theme's versions older than the one in use (plugins:install); without confirm, which ones |
| POST | `/api/appearance/themes/rollback` | Return an uploaded theme to the version it came from (plugins:install); without confirm, what would change |
| POST | `/api/appearance/themes/update` | Make an uploaded theme use a newer kept version (plugins:install); without confirm, what would change |
| POST | `/api/appearance/themes/upload` | Upload a theme as a zip, the raw bytes as the body (plugins:install): it is checked and kept; none of its code runs |
| GET | `/api/appearance/tokens` | The active theme's tokens, with the site's overrides and those it ignores |
| PUT | `/api/appearance/tokens` | Replace the site's overrides of the active theme's tokens |

## `/api/authors`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/authors` | List the public profiles of the users, to filter entries by author |

## `/api/blocks`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/blocks` | The blocks of installed plugins, for the editor |

## `/api/collections`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/collections/:collection/entries` | List entries the actor may see |
| POST | `/api/collections/:collection/entries` | Create an entry; the actor becomes its author |
| DELETE | `/api/collections/:collection/entries/:id` | Delete an entry and its revisions for good; the page chosen as front page or posts page needs confirm |
| GET | `/api/collections/:collection/entries/:id` | Get an entry |
| PATCH | `/api/collections/:collection/entries/:id` | Change an entry; send expectedVersion to detect concurrent edits |
| POST | `/api/collections/:collection/entries/:id/move` | Move an entry of a sortable or hierarchical collection next to a sibling; a new parent that changes published addresses needs confirm |
| POST | `/api/collections/:collection/entries/:id/restore` | Take an entry out of the trash as a draft |
| GET | `/api/collections/:collection/entries/:id/revisions` | Revisions of an entry |
| POST | `/api/collections/:collection/entries/:id/revisions/:revisionId/restore` | Put the values of a revision back, as a new change |
| POST | `/api/collections/:collection/entries/:id/status` | Change the status of an entry (draft, review, scheduled, published, archived) |
| GET | `/api/collections/:collection/entries/:id/template-reads` | **Internal**, for the admin; it may change in any version. What the template of an entry's page reads besides it, and whether it shows its text; needs permission to edit the entry |
| POST | `/api/collections/:collection/entries/:id/trash` | Move an entry to the trash |
| GET | `/api/collections/:collection/templates` | The named templates the active theme offers for a collection's entries |

## `/api/config`

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/config/export` | Write the config created in the admin to the config folder |
| POST | `/api/config/import` | Plan (?dryRun=true) or apply the config folder to the database with ?expectedPlanHash=; destructive changes need ?confirm=true, removals ?prune=true |
| GET | `/api/config/status` | Drift between the database and the last export or import, and secret settings |

## `/api/entries`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/entries/counts` | Live entries by collection and status, across the collections the user reaches, as the user may see them |
| GET | `/api/entries/recent` | The live entries edited last across collections, newest first, as the user may see them |

## `/api/health`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/health` | Liveness check |

## `/api/install`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/install` | Whether the site waits to be installed, and what the installer asks |
| POST | `/api/install` | Create the first admin with the setup token, store the site's name and language |

## `/api/mail`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/mail/status` | The mail server of cms.config.ts, without its password, and the queue of messages |
| POST | `/api/mail/test` | Sends a test message now to the signed-in admin's own address, 5 an hour at most |

## `/api/me`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/me` | The signed-in user's own account |
| PATCH | `/api/me` | Change one's own name |
| POST | `/api/me/password` | Change one's own password with the current one; other sessions end, this one stays |

## `/api/media`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/media` | List the media library, newest first |
| POST | `/api/media` | Upload a file: the raw bytes as the body, its type as Content-Type, ?filename= |
| DELETE | `/api/media/:id` | Delete a media item; refused while entries or singletons use it |
| GET | `/api/media/:id` | Get a media item |
| PATCH | `/api/media/:id` | Change the alternative text of a media item |

## `/api/menu-locations`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/menu-locations` | The active theme's menu locations and the menu assigned to each |
| PUT | `/api/menu-locations` | Assign menus to locations |

## `/api/menus`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/menus` | List the menus |
| POST | `/api/menus` | Create a menu |
| DELETE | `/api/menus/:id` | Delete a menu; one that fills locations needs ?confirm=true |
| GET | `/api/menus/:id` | Get a menu with its items |
| PUT | `/api/menus/:id` | Save a menu whole: its name and every item |

## `/api/plugins`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/plugins` | The plugins on disk and installed, safe mode, and the copies of their tables |
| POST | `/api/plugins/activate` | Activate a plugin: its module, its tables (destructive steps need confirm), then activate |
| GET | `/api/plugins/admin` | The running plugins' admin pages, slots and block editors, for the signed-in user |
| POST | `/api/plugins/approve` | Approve every permission a plugin declares |
| POST | `/api/plugins/deactivate` | Deactivate a plugin; its data stays. When entries use its blocks, confirm is needed first |
| POST | `/api/plugins/delete-versions` | Delete an uploaded plugin's versions older than the one in use; without confirm, which ones |
| POST | `/api/plugins/install` | Install a plugin: record it; none of its code runs |
| POST | `/api/plugins/restore-data` | Restore the data an uninstall deleted, from the copy taken then; without confirm, what it brings back |
| POST | `/api/plugins/rollback` | Return an uploaded plugin to the version its last update came from; without confirm, what it loses |
| POST | `/api/plugins/snapshots/delete` | Delete a copy of a plugin's tables |
| POST | `/api/plugins/uninstall` | Uninstall a plugin, keeping its data unless deleteData is confirmed |
| POST | `/api/plugins/update` | Move an uploaded plugin to another uploaded version, without a restart; without confirm, what it approves and changes |
| POST | `/api/plugins/upload` | Upload a plugin as a zip, the raw bytes as the body (plugins:install): it is checked and kept; none of its code runs |

## `/api/preview`

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/preview/collections/:collection/entries/:id` | Render a saved entry's page with unsaved values, in draft mode; 404 without access to the entry |

## `/api/schema`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/schema/collections` | List the collections defined in code and in the admin |
| POST | `/api/schema/collections` | Plan (?dryRun=true) or create a collection from the admin |
| DELETE | `/api/schema/collections/:slug` | Plan (?dryRun=true) or remove a collection created in the admin with its content; needs ?confirm=true |
| GET | `/api/schema/collections/:slug` | Get a collection definition |
| PUT | `/api/schema/collections/:slug` | Plan (?dryRun=true) or change a collection created in the admin; destructive changes need confirm |
| GET | `/api/schema/singletons` | List the singletons defined in code and in the admin |
| POST | `/api/schema/singletons` | Plan (?dryRun=true) or create a singleton from the admin |
| DELETE | `/api/schema/singletons/:slug` | Plan (?dryRun=true) or remove a singleton created in the admin with its content; needs ?confirm=true |
| GET | `/api/schema/singletons/:slug` | Get a singleton definition |
| PUT | `/api/schema/singletons/:slug` | Plan (?dryRun=true) or change a singleton created in the admin; destructive changes need confirm |
| GET | `/api/schema/taxonomies` | List the taxonomies defined in code and in the admin |
| POST | `/api/schema/taxonomies` | Plan (?dryRun=true) or create a taxonomy from the admin |
| DELETE | `/api/schema/taxonomies/:slug` | Plan (?dryRun=true) or remove a taxonomy created in the admin with its content; needs ?confirm=true |
| GET | `/api/schema/taxonomies/:slug` | Get a taxonomy definition |
| PUT | `/api/schema/taxonomies/:slug` | Plan (?dryRun=true) or change a taxonomy created in the admin; destructive changes need confirm |

## `/api/settings`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/settings` | Every setting with its value, or its status for a secret |
| PUT | `/api/settings` | Change some settings; locked ones are refused, destructive effects need confirm |

## `/api/singletons`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/singletons/:slug` | The data of a singleton in a locale (?locale=, default: the site's) |
| PUT | `/api/singletons/:slug` | Change the data of a singleton in a locale |

## `/api/site`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/site` | The site's name, base URL and language |

## `/api/system`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/system/backups` | The scheduled backups: the last good one, the next, and why the last failed |
| POST | `/api/system/backups/run` | Make a scheduled backup now; 409 while one is running |
| POST | `/api/system/cache/clear` | Empty the page cache: every page renders again on its next visit |
| GET | `/api/system/hooks` | Hooks switched off by the circuit breaker, and its events |
| GET | `/api/system/jobs` | Plugins' scheduled jobs: waiting, running and dead |
| POST | `/api/system/jobs/:id/retry` | Run a dead job again now, with its attempts counted from zero |
| POST | `/api/system/lost-secrets/dismiss` | Dismiss the notice of a secret its plugin made again after a restore without the key (ADR 0060) |
| GET | `/api/system/sample-content` | The sample content's load: whether the site has one, and how it went |
| POST | `/api/system/sample-content/discard` | Remove the notice of a failed load of the sample content, and its log |
| POST | `/api/system/sample-content/retry` | Load the sample content again after a failed load, on a site still empty |
| GET | `/api/system/status` | Site notices, the themes, unknown types and template errors |

## `/api/taxonomies`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/taxonomies/:taxonomy/terms` | List the terms of a taxonomy |
| POST | `/api/taxonomies/:taxonomy/terms` | Create a term |
| DELETE | `/api/taxonomies/:taxonomy/terms/:id` | Delete a term; a term in use needs ?confirm=true |
| GET | `/api/taxonomies/:taxonomy/terms/:id` | Get a term |
| PATCH | `/api/taxonomies/:taxonomy/terms/:id` | Change a term |
| GET | `/api/taxonomies/:taxonomy/terms/:id/usage` | What deleting a term would change |

## `/api/users`

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/users` | List users |
| POST | `/api/users` | Create a user with a role and a password |
| DELETE | `/api/users/:id` | Delete a user (not oneself); one with content needs ?reassignTo=<an author, editor or admin>; ?dryRun=true answers what the user owns |
| GET | `/api/users/:id` | Get a user |
| PATCH | `/api/users/:id` | Change a user; a new role signs them out; nobody removes their own admin role |
| POST | `/api/users/:id/password` | Set a new password; the user is signed out everywhere |
