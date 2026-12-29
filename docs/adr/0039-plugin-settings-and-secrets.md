# 0039. Plugin settings and secrets

- Status: Accepted
- Date: 2026-12-13

## Context

Almost every plugin needs settings, and many need secrets: a payment gateway's key, an SMTP password, a webhook's signing secret. A non-technical user must be able to paste a secret in the admin, as in WordPress. Phase 2 built the core's settings registry, secrets encrypted with `CMS_ENCRYPTION_KEY`, the lock model of `cms.config.ts`, and an export that writes `{ "$env" }` references instead of values. It noted (2026-12-05) that plugins would register their own settings with generated forms, and typings in `defineConfig`.

## Decision

- A plugin declares its settings in `definePlugin` with a Zod schema per key, a default, and whether the key is a secret. Their keys are stored as `plugin.<plugin>.<key>`, in the same settings table and registry as the core's.
- The admin generates their form under the plugin's settings page, using the generated forms of phase 2.
- **Secrets** use the core's encryption. They are never returned by the API and never exported: the export writes a `$env` reference, as for the core.
- **Locking:** `cms.config.ts` can set and lock a plugin's settings like the core's, with types in `defineConfig` derived from the plugin's schema.
- A plugin reads and writes only its own keys (`settings`, ADR 0034). Reading them is synchronous from a snapshot that the core refreshes when they change, so hot paths do not query the database.
- Uninstalling with "delete the data" removes the plugin's settings and secrets too, in the same dry run.

## Amendment (2026-12-14, phase 4 step 3c)

- **Declared in `plugin.json`, not in `definePlugin`.** For the reason blocks are (ADR 0036): the server checks, stores, locks and exports a plugin's settings, and the admin builds their form, without running its code, also while it is inactive, failed or in safe mode. `settings` take the field vocabulary (`text`, `url`, `email`, `number`, `boolean`, `select`, with a `default`); `secrets` take a name, a label and the variable they suggest (`env`); `settingLabels` translates their labels. Collection-only options are refused, a name is used once among both, and declaring any needs the `settings` permission. Checks across fields, if ever needed, come later as an optional `validate` of the module, run only while the plugin is active.
- **Registered for every plugin found**, installed or not, as `plugin.<package name>.<setting>` (the last dot separates the setting, since a package name may hold dots). A stored value whose plugin is gone stays, as for a theme's tokens.
- **A secret never stops the boot.** It is logged as missing; reading it throws. As for the core's secrets, the variable a plugin suggests is read only once the secret points to it (`{ "$env": NAME }` in the admin, `cms.config.ts` or the import).
- **The context.** `context.settings.get(name)` reads from a snapshot taken at activation and refreshed by the `settings:changed` event; `set` checks values as the admin does (a locked setting is refused) and refreshes the snapshot before returning; `secret(name)` reads the secret when used. Only the names the manifest declares are reachable. All need `settings`.
- **Uninstalling with "delete the data"** lists the stored keys in the dry run and deletes them with the tables.
- **Typings in `defineConfig`:** a manifest is JSON, so its settings cannot type `cms.config.ts`. A plugin's keys are accepted as strings and checked at boot against the declaration, with the same errors as the core's.

## Amendment (2026-12-20, phase 4 step 5c-3)

- **`settingDescriptions`** translates the descriptions of settings and secrets, by name and then by locale, as `settingLabels` does their labels. A translation needs a description to translate, its text may be as long as a description (1000 characters, where a label takes 80), and its locales are BCP 47 tags stored canonical. The admin's settings form picks it as it picks a label. The map plugin uses it to say, in each language, that loading tiles shows the visitor's IP address to the provider.

## Amendment (2026-12-20, phase 4 step 5d-2): a secret the plugin makes

- **`settings.setSecret(name, value)`:** a plugin stores a secret it makes, such as a webhook's signing key, encrypted as one entered in the admin. It is refused when the site has no encryption key or the secret is locked in `cms.config.ts`. Its value is never listed nor exported; the export writes it as an `{ "$env" }` reference, as any encrypted secret.
- **`settings.secretStatus(name)`:** where a secret stands, never its value (`env`, `encrypted` or `null`, and whether it is available), so a plugin makes one only when there is none and never replaces a variable the admin chose.

## Amendment (2026-12-22, phase 5 step 3b): `"generated"`

- **A secret declaration may say `"generated": true`** (optional, `false` by default): the plugin makes that secret itself, and promises to create it whenever it does not exist, in `activate`, with `settings.secretStatus` and `settings.setSecret`. After a restore without the key (ADR 0060) System then says a new value was made and must be copied where the old one was, instead of asking a person to type it. Forms marks its `webhookSecret` so.

## Consequences

- Plugin settings get validation, locking, export and secrets for free, and look like the core's settings.
- A plugin's schema change follows the settings rules: unknown stored keys are kept and reported, invalid values fall back to the default with a notice.
