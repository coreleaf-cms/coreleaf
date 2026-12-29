# 0049. Plugin blocks that widen the page's CSP

- Status: Accepted
- Date: 2026-12-16
- Amends: [0029](0029-public-assets-islands-and-csp.md), [0034](0034-plugin-permissions-and-scoped-context.md)

## Context

The public site's Content-Security-Policy (ADR 0029) allows images and connections only from the site itself and the media origin. The interactive map block of phase 4 step 5c loads map tiles from a provider the site's owner chooses, which that policy refuses. ADR 0029 left "a plugin permission that widens the CSP" as a phase 4 question. The owner decided (2026-12-15) that a block declares the origins it needs, taken from one of its plugin's settings, under a new permission, and that the core adds them only on the pages that use the block.

## Decision

- **A new permission, `render:csp`**, in the closed vocabulary. Its scope lists, by directive, the settings that give origins: `"render:csp": { "img-src": ["tileUrl"] }`. In words: "Let visitors' browsers load images or data from the addresses you set in its settings", followed by the `directive setting` pairs.
- **A block declares it** in `plugin.json`: `"blocks": { "map": { "csp": { "img-src": ["tileUrl"] } } }`. The permission's scope lists exactly what the blocks declare; a missing or extra pair refuses the manifest, as `content:define` does.
- **Two directives only: `img-src` and `connect-src`.** Never `script-src`, `style-src`, `frame-src`, `default-src` or any other: a block cannot bring code, styles or frames from another origin. A new directive is a change to this ADR.
- **Origins come only from settings**, never written in the manifest: the owner chooses the provider. Each named setting is a `text` or `url` setting of the plugin; its default, if any, must be a valid source.
- **What a value may be (`cspSource` in `@coreleaf/schema`):** empty (no origin), or an `https:` address or URL template such as `https://tile.example.org/{z}/{x}/{y}.png`, whose host is a lowercase DNS name with a dot: no wildcard, no placeholder (`{s}`), no IP address, no port, no user or password, and no white space, control character, quote, backslash, comma or semicolon anywhere. The path and query may hold anything else; only `https://<host>` enters the policy, written by the core, so a value can never add a directive or a header.
- **Checked when it is set:** the settings service refuses a value that is not a valid source with `invalid_csp_source`, in the admin and in a config import. A stored value that is not valid (written before the binding, or around the service) gives no origin and logs a warning naming the setting and the block.
- **Only on the pages that render the block:** the render records the node types it rendered; the page's policy adds, per directive, the origins of the running plugins' blocks among them, sorted and without duplicates. A page without the block, a page whose plugin is inactive (the block shows its neutral fallback) and the site's default policy never carry them. The policy is stored with the page in the cache; a plugin setting's change empties the cache (ADR 0028), so cached pages follow the new value.
- **Approvals:** an update that adds a directive or a setting to the scope asks for approval again (ADR 0034).

## Consequences

- A map, a chart or an embed of a data service can load what it needs from a provider without loosening the site's policy for every page.
- The owner sees, before activating, that the plugin will let visitors' browsers reach addresses set in its settings, and chooses them.
- Loading from another origin shows the visitor's IP address to it: the plugin's setting says so in its description (the map's does).
- The admin's own CSP is not affected: blocks' editors run in the admin under ADR 0037.
