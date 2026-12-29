# 0033. Plugin package, static manifest and lifecycle

- Status: Accepted
- Date: 2026-12-13
- Amended: 2026-12-14 (step 1d: the order of activation, failures, the context)

## Context

ADR 0004 fixed that plugins declare their permissions in a manifest and that two trust levels exist; phase 1 left `PluginManifestSchema` (name, version, `engines.cms`, permissions, entry). Phase 3 gave themes a static `theme.json` validated without running code (ADR 0026), which the zip upload of phase 4 relies on. Phase 4 builds the plugin contract first: blocks and every other extension point are registered by a plugin, so the package, its manifest and its lifecycle come before them.

## Decision

### The package

- A plugin is an ES module package (`"type": "module"`, like themes, ADR 0026) with a static manifest, `plugin.json`, at its root. The manifest is validated, listed and compared with the running core **without importing the module**.
- `plugin.json` extends `PluginManifestSchema`:
  - `name`, `version` and `engines.cms`;
  - `permissions` (ADR 0034);
  - `entry`, a path inside the package;
  - the declared tables (ADR 0035);
  - the blocks and their assets (ADR 0036);
  - the admin modules (ADR 0037);
  - labels and descriptions in the same translated-label schema as `theme.json`;
  - `icon` (amended 2026-12-28): its icon in the admin, a name from the closed list `PLUGIN_ICONS` of lucide's icons, so a plugin brings no image of its own and every icon is drawn alike. Any kebab-case name parses, so a name a newer CMS adds does not break an older one; one outside the list shows `plug`, and `cms check` warns.
- The module's default export is `definePlugin(...)` from `@coreleaf/plugin-kit`. What the module registers (blocks, hooks, routes, jobs) must match what the manifest declares; a mismatch is refused at activation, naming the item.
- Discovery: the bundled plugins (ADR 0045), the plugins listed in `cms.config.ts`, and those installed from a zip (ADR 0044).

### Lifecycle

`install → activate → deactivate → uninstall`, each step recorded with who and when.

- **Install:** the manifest is valid, `engines.cms` matches the running core, and the permissions are in the vocabulary. Nothing of the plugin runs yet.
- **Activate:**
  - the permissions it declares must all be approved (ADR 0034);
  - the module is imported, with a timeout like themes, **before** the migrations and without any access to the database: the context does not exist yet, so a module that uses it at import fails clearly. A module that does not load changes nothing in the database. The URL carries the version, so a new version is a new module (ADR 0044);
  - its registrations are checked against the manifest;
  - the plugin's migrations are planned and applied (ADR 0035); destructive steps need a confirmation;
  - its activation hook runs, with a timeout, and receives the context of its permissions.
- **Deactivate:** its hooks, routes, blocks, jobs and admin pages stop; its data is not touched.
- **Uninstall:** deactivate, then "keep the data" (the default) or "delete it", the latter with a dry run and confirmation (ADR 0035).
- An update that asks for new permissions waits for an admin's approval before it is activated (ADR 0004).

### Safe boot

- A plugin that fails to import or to activate is left deactivated, with a notice in Settings → System and on the dashboard, and the site boots. The failure is the `plugin_failed` notice of System, kept until the plugin activates or is uninstalled; it says which step failed: the module, the migration of its tables, or `activate`. Its message is plain text cut to 300 characters, without a stack (it may hold HTML or secrets); the stack goes to the server's log only.
- At boot, a plugin whose new version asks for permissions not approved yet, or whose tables need a confirmed change, is also left deactivated with that reason. The circuit breaker of ADR 0008 keeps deactivating plugins that fail repeatedly at runtime.
- `CMS_SAFE_MODE=1` boots without any plugin other than the bundled ones, to recover a broken site. The admin shows that the site is in safe mode. The other plugins keep their `active` status, so they load again once safe mode is off; they cannot be activated while it is on.

## Consequences

- The admin and the zip upload list and check a plugin from its files alone, as with themes.
- Every extension point adds a field to `plugin.json` and a registration to `definePlugin`, both checked against each other.
- A broken plugin cannot keep the site from booting; a plugin that never loads is visible in System instead of failing silently.
- Dependencies between plugins (`requires`) are out of scope in phase 4: no plugin of this phase depends on another.
