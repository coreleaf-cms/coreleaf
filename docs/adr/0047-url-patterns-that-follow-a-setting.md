# 0047. URL patterns that follow a setting

- Status: Accepted
- Date: 2026-12-16

## Context

The permalink of posts is a setting of the core (`posts.permalink`) with an effect only the core could attach: it checks the pattern, counts the published posts that move, and keeps their old paths in the slug history (ADR 0016, ADR 0025). When posts become a bundled plugin (ADR 0045), the plugin needs the same, and so will any plugin with public entries (a shop at `/tienda/:slug`). A plugin's code cannot do it: moving routes is the core's.

## Decision

- **A plugin's collection may bind its URL pattern to one of its settings**, in `plugin.json`: `"routing": { "pattern": { "setting": "permalink" } }`. The manifest reads it as `routing: { pattern: <the setting's default>, setting: "permalink" }`. The setting must be declared as a `text` setting with a default, and the default must be a valid pattern; otherwise `plugin.json` is refused with a field error.
- **Only plugins:** `routing.setting` in `cms.config.ts` or in the admin's collections is refused (`pattern_setting`).
- **The core owns the effect for any collection**, found by the setting's key (`plugin.<name>.<setting>`) when it changes (`effectOf` of the settings service and the config import): a value that is not a pattern is a field error on the setting (`invalid_pattern`); the dry run counts the published entries whose address changes, and the change needs confirmation when any do; applying it moves their routes and keeps the old paths in the slug history (301), as the posts permalink does; the page cache is emptied.
- **The stored pattern is the setting's:** a plugin's new version (or a rollback) that declares the same binding keeps the stored pattern instead of its default. A collection created after the setting was changed starts with the setting's value.
- The admin's plugin settings dialog shows how many published entries change address and saves only on a second, explicit confirmation of the same values.

## Consequences

- `posts` moves its permalink to `plugin.@coreleaf/plugin-posts.permalink` in step 5a-3 with no private API.
- A setting deleted (back to its default) does not move the URLs, as for `posts.permalink`.
- Like the roles (ADR 0046), which collection follows which setting is read from each process's memory.
