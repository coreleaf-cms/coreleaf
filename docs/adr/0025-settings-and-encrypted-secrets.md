# 0025. Settings from the admin and encrypted secrets

- Status: Accepted
- Date: 2026-12-05

## Context

Phase 1 left a settings registry (ADR 0010): secret settings exist only as `{ "$env": NAME }` references, and settings set in `cms.config.ts` are locked. Phase 2 moves settings to the admin (media limits, the posts permalink, S3, later SMTP). A non-technical user must be able to paste a secret, such as an SMTP password, into the admin, as in WordPress, without setting environment variables. Decided on 2026-12-04: such secrets are stored encrypted in the database.

## Decision

### Locked settings

- A setting set in `cms.config.ts` is locked: the API returns it with `locked: true` and refuses writes to it, and the admin shows it read-only with the note "defined in cms.config.ts". Otherwise it is editable from the admin and stored in `cms_settings`. This is the `wp-config.php` constants model.

### Encryption

- AES-256-GCM with `node:crypto`; no new dependency.
- A random 12-byte IV for each encrypted value.
- The setting's name is the additional authenticated data (AAD), so an encrypted value copied from one setting to another fails to decrypt.
- Stored format: `v1:<keyId>:<iv>:<ciphertext and tag>`, base64url. `keyId` is derived from the key (the first bytes of its SHA-256), so a future key rotation can tell which key encrypted each value without migrating the format.
- The API never returns a secret. Secret settings are write-only: reads return only whether they are set, and the admin shows "set" or "not set". The config export writes a `{ "$env" }` reference with a suggested name and a notice, never the value (ADR 0010).
- A `{ "$env" }` reference keeps working as today and takes precedence over a stored value.

### The key

1. `CMS_ENCRYPTION_KEY` (32 bytes, base64), when set, is used and takes precedence.
2. Otherwise, the key is read from a file in the data directory, `CMS_DATA_DIR` (default `./data`), named `encryption.key`. The installer generates it with a random key (ADR 0024), as WordPress generates the salts of `wp-config.php` when installed. It is written with permissions `600`, outside any served path: `/media/*` only serves keys of media rows (ADR 0017), never arbitrary files.
3. With neither the variable nor the file (for example, the file was deleted), the admin does not allow saving secrets and explains why. `{ "$env" }` secrets keep working.

If encrypted values exist but no key can decrypt them (no key at all, or a different `keyId`), the config status reports an error, and the admin lists the secrets that became inaccessible so they can be entered again. They are never treated as empty.

A site installed before this change, with no key, can create the file with a CLI command; the command refuses when encrypted values exist, so it never orphans them.

### The data directory

- `CMS_DATA_DIR` (default `./data`) holds the site's data. The defaults of the database and the uploads derive from it: `sqlite:<dataDir>/cms.db` and `<dataDir>/uploads`. One variable moves everything.
- `CMS_DATABASE_URL` and `CMS_UPLOADS_DIR` still take precedence when set.

### Backups

- A database backup without the key file does not expose the secrets.
- To restore the secrets, both the database and the key file must be backed up. The README and the admin say so.

## Consequences

- One-click installs can store secrets from the admin with no setup, and sites that manage secrets in their environment keep doing so.
- Losing the key file loses the stored secrets, not the site: they are re-entered in the admin.
- Key rotation (re-encrypting with a new `keyId`) is future work; the format already supports it.

## Amendment (2026-12-05): implementation details

Decided with the owner while implementing phase 2, task 3.

- **Settings in `cms.config.ts`:** a generic `settings` block, `settings: { siteName: "Shop", "posts.permalink": "/blog/:slug" }`, replaces the per-feature keys. At boot the settings registry checks it: an unknown key, an invalid value, or a secret given by value fails the boot with every problem under `settings.<key>`. A secret takes only `{ "$env": "NAME" }` there, because the file goes to version control.
- **Typing:** `defineConfig` types `settings` from the built-in settings (`SiteSettingsSchema` in `@coreleaf/schema`): the editor completes their keys, and an unknown key or a value of the wrong type is a type error. Settings of plugins (phase 4) are checked at boot only, until they get typings.
- **Locked values are stored:** at boot, the values `cms.config.ts` sets are written to `cms_settings`, so every reader (locales, media limits, the permalink) sees them. Locked secrets are not stored: their reference is read from the config, so a stored encrypted value survives. Removing a key from `cms.config.ts` keeps its last value, now editable.
- **Stored shape:** an encrypted secret is stored as `{ "$encrypted": "v1:<keyId>:<iv>:<data>" }`, next to `{ "$env": "NAME" }` references.
- **Writes:** a secret takes its value as text (stored encrypted), a `{ "$env" }` reference, or `null` to remove it. Without a key, a value is refused under the setting's key with the reason.
- **Status:** each secret reports `source` (`env`, `encrypted` or none), `available`, `locked` and `error`. An encrypted value that cannot be read (no key, another key, damaged or copied from another setting) has an `error`. `cli config status` exits with 1 when one does, as with drift. A required secret without a usable value stops the boot.
- **Import:** the export writes an encrypted secret as a `{ "$env" }` reference. Importing that reference where the variable is not set keeps the encrypted value, with a notice, so exporting and importing on the same site never loses a secret. When the variable is set, the reference replaces it. Plans show an encrypted value as `{ "$encrypted": true }`, never its ciphertext.
- **Built-in settings:** `siteName`, `defaultLocale`, `enabledLocales`, `posts.permalink` (default `/:slug`; checked like a URL pattern, without `:path`), `media.maxBytes` (default 10 MB), `media.allowedMimeTypes` (default every supported type) and `media.pdfDisposition` (default `attachment`). `posts: { routing }` and `media: { limits }` are retired from `cms.config.ts`: they fail with a message that names the setting to use instead. `posts` takes only `true` or `false`.
- **The permalink changes at once:** changing `posts.permalink` in the admin recomputes the routes of posts with the dry run of a definition change (ADR 0016): when published posts move, the API answers `migration_needs_confirmation` with `details.routes`, and the request is sent again with `confirm: true`. An import that changes it shows the change in its plan with `effect: { destructive, details }`, and a destructive one makes the whole import need `?confirm=true`. At boot, posts are built with the stored permalink; a value locked in `cms.config.ts` that moves published posts still needs `CMS_CONFIRM_DESTRUCTIVE` for one boot.
- **Media limits** are read on each upload and served file, so a change applies at once.
- **API:** `GET /api/settings` and `PUT /api/settings` (`{ values, confirm? }`), both with `settings:manage`. The response lists every setting (`key`, `locked`, `value`, `secret`) and `encryption.available`. Issues name the setting under `["body", "values", key]`. Using a secret that has no usable value is `secret_unavailable` (503): the site's setup, not the request, is at fault (ADR 0017).

## Amendment (2026-12-06, phase 2 task 6b): one confirmation, and the settings screen

- **One confirmation for every effect.** `PUT /api/settings` runs the dry run of every changed setting with an effect before applying any. When some change published content, it answers once (`migration_needs_confirmation`), with all their details together (`routes` for the permalink, `locale` for the site's language, ADR 0012), so the admin shows them in a single dialog. With `confirm`, the effects apply in key order. The language effect writes `defaultLocale` in the same transaction as the content it moves, so they never disagree.
- **The screen.** One screen with a section per address (`/settings/general`, `language`, `links`, `media`, `secrets`) and one draft across them: moving between sections keeps it, leaving the screen asks (the guard of the forms). A sticky bar, "Unsaved changes · Discard / Save changes", appears while there are changes; secrets are saved one by one, apart from the draft. A section whose settings have errors is marked in the menu.
- **Fields in plain language.** The permalink offers named presets ("Post name", "Date and name", "Month and name", "Blog prefix") with an address of the site itself (the latest published post, else a sample), and "Custom", which shows a field with buttons that insert keys at the caret, a live preview and the server's own rules (`SiteSettingsSchema` from `@coreleaf/schema`) before saving. The site's language is one searchable field (`Combobox` of `@coreleaf/admin-ui`) of a curated list named with `Intl.DisplayNames`, saving `defaultLocale` and `enabledLocales` together until phase 6. File types are checkboxes of the types the server supports, and the maximum size shows the server's hard limit (ADR 0015).

## Amendment (2026-12-07, phase 3 step 2b): what follows a stored change

A setting's effect has three steps: `preview` (the dry run), `apply` (before the value is stored, and it may refuse it) and, new, `committed`, run after the value is stored, outside its transaction, with the actor who made the change. The first user is `theme.active` (ADR 0026).

- **Never reverted.** Once a value is stored, nothing that follows takes it back. `committed` works around what goes wrong (the theme falls back to the base theme) and returns notices; it does not throw. Should one throw anyway, the service turns the error into a notice.
- **Success with notices.** `PUT /api/settings` and the config import answer with success and the notices (`notices` in both responses), never with a 500, when what follows a stored change goes wrong.
- **Idempotent, and the same path at boot.** Running `committed` again with the same value changes nothing more. At boot the effect's owner takes the same path from the stored value (for themes, `start` and `committed` share one function), so a restart ends where the change did.
- **A lenient read schema.** A setting may have a `read` schema, more lenient than the one its values are written with. It reads the stored value, exports it and imports it; the import adds a notice naming what the write schema refuses. The first user is `theme.tokens.<theme>` (ADR 0030): it is written against the theme's tokens and read by the token grammar alone.
- **A setting's own capability** (amended on 2026-12-08, phase 3 step 2e). A setting may name a `capability` that changes it besides `settings:manage`: `theme.active` and every `theme.tokens.<theme>` name `theme:manage`. The settings service checks it per key, all or nothing: one key the actor may not change refuses the whole change. Reading every setting (`GET /api/settings`) and `PUT /api/settings` still need `settings:manage`; a `theme:manage` role reaches those settings only through Appearance's routes, which call the same `update`. So locks, validation, effects and the log are the same by either path.

## Note (2026-12-16, phase 4 step 5a-3)

`posts.permalink` is no longer a setting of the core: it became `plugin.@coreleaf/plugin-posts.permalink` (ADR 0047). The old key is still read from `cms.config.ts`, an import and the database, with a notice, and its stored value moves to the new key at boot.
