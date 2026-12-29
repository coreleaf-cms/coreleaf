# @coreleaf/core

Headless CMS engine without HTTP (ADR 0001): collections, entries, hooks and plugins. It reaches the database only through the repositories of `@coreleaf/db`.

## Access

Every service operation takes `{ actor }` (ADR 0009): `userActor(id, role)`, `ANONYMOUS_ACTOR` or `SYSTEM_ACTOR` (boot, CLI and tests only). `createCapabilityRegistry()` maps the roles `admin`, `editor`, `author` and `contributor` to capabilities and registers plugin capabilities; pass it as `capabilities` to the services. Denied operations throw `UnauthenticatedError` or `ForbiddenError`; entries the actor may not see are not found.

## Media

`createMediaService({ database, storage, registry })` uploads, reads, lists, updates `alt` and deletes media (ADR 0015). Uploads are checked while they stream: size limit, SHA-256 checksum and the first bytes against the declared type. Media in use is not deleted (`MediaInUseError`). `createLocalStorage({ root })` is the local `StorageDriver`.

## Users

`createUsersService({ database, passwords })` lists, creates, updates and deletes users with `users:manage` (ADR 0014). A user with content is deleted only with `reassignTo`; the last admin keeps the role; changing the role or the password signs the user out. `bootstrapAdmin` creates the first admin when there are no users. `publicProfile` returns only the id and the name.

## Schema registry

`createSchemaRegistry({ database, collections, singletons, taxonomies })` loads every definition at boot (ADR 0007, ADR 0013):

- Definitions in code are applied and stored with source `code`; a destructive change refuses the boot unless `confirmDestructive` is set. Runtime definitions are loaded from the store; a slug defined in both is a boot error.
- References (`supports.taxonomies`, `term` and `relation` fields, also inside groups) are checked in a second pass against the complete set, so collections can relate to themselves or to each other. Runtime changes are checked against the registry as it would be after the change.
- `registry.collections`, `registry.singletons` and `registry.taxonomies` create, update and remove runtime definitions. Collections and singletons return the migration result; taxonomies return a dry run (`termsLosingParent`, `termsDeleted`) and need `confirm` when it is destructive.

## Entries

`createEntriesService({ database, registry, document })` creates, reads, lists, updates, trashes, restores and deletes entries, following ADR 0007 (validation by status) and ADR 0012 (slugs, locales, statuses, trash):

- Values are validated with `collectionToEntrySchema()`; pass the content registry's `documentSchema` as `document` to validate rich text types. References (relation, media, term) must exist.
- Updates are partial: only the fields present change, and `null` clears a field.
- `incomplete` reports entries that do not pass the publish rules; it is computed, not stored.
- `scheduled` is refused until phase 6.
- `terms: { [taxonomy]: termId[] }` assigns terms; a taxonomy present replaces its set, absent ones are not touched.
- Revisions are stored after every change when the collection supports them (values and terms), and can be restored.
- Every write increments `version`. Pass `expectedVersion` to an update to get a `conflict` if someone else saved meanwhile (ADR 0008).

## Hooks

`createHooks({ timeouts, breaker, logger })` returns the hook bus; pass it as `hooks` to `createEntriesService`. `HookMap` lists every hook with its payload (ADR 0008):

- `hooks.hook(name, handler, { owner, priority })`: lower `priority` runs first (default 10); equal priorities run in registration order. Returns a function that removes the handler.
- Filters (`entry:beforeCreate`, `entry:beforeUpdate`) transform the input; their result is validated, and an invalid one is discarded. They run before the write, outside the transaction.
- Actions after the write (`entry:after*`, `entry:statusChange`) run after the commit and never fail the operation.
- A handler that throws, rejects or exceeds its timeout (5 s; 1 s while rendering) is logged and skipped. Five failures of one owner in ten minutes disable all its handlers (`disabledOwners()`, `events()`).
- `throw new HookRejection(message)` in a `before*` hook stops the operation without counting as a failure. Handlers owned by `core` are not isolated.

## Terms and singletons

- `createTermsService({ database, registry })`: create, get, list, update and delete terms. Slugs are generated from the name and every slug change is kept for redirects. Deleting a term moves its children to its parent; a term in use returns its `usage` and needs `confirm`.
- `createSingletonsService({ database, registry, document })`: `get(slug, locale?)` returns the defaults with `exists: false` until the first `update`; updates are partial and use the publish rules; `invalid` reports stored data that no longer passes them.

Errors extend `CmsError` and carry a stable `code`: `not_found`, `validation` (with `issues`), `conflict`, `unauthenticated`, `forbidden`, `hook_rejected`, `not_implemented`, `migration_needs_confirmation` and `migration_not_applicable`.

Locales come from the settings `defaultLocale` and `enabledLocales` (`readLocaleSettings`, `writeLocaleSettings`); without them, `"en"`.
