# 0048. SEO by shape

- Status: Accepted
- Date: 2026-12-16

## Context

Phase 4 rewrites SEO as a bundled plugin (task 5, ADR 0045). The core wrote the meta description, Open Graph and the preview image itself, from fields it found by their names. A plugin with `render:head` (ADR 0038) received the page's path and the id of its entry; to read the entry it needed `content:read` with every collection's slug, and permissions have no wildcards (ADR 0034). A plugin could not read the SEO data of a collection it does not know in advance, such as a shop's products.

## Decision

- **The SEO group is a contract by shape:** any collection with a public top-level `group` named `seo` (`SEO_GROUP`) holding the `text` fields `title` and `description`, and optionally the `media` field `image`, has an SEO group. `seoGroupOf` in `@coreleaf/schema` says whether a collection has one; no collection slug is involved.
- **The core gives data, never SEO policy.** Besides the path, URL, locale and kind, the page a `render:head` receives carries:
  - `site`: the site's name (else its host) and its tagline;
  - `termDescription` on a term's page;
  - `shown` for an entry: its collection's `roles` (`index`, `frontPage`, ADR 0046), its `preview` (summary and image, ADR 0046), and its `seo` group resolved by `entrySeo` (empty texts as `null`, the image as its published media item), or `null` when the collection has none of that shape or it is internal.
- These are the entry's public values, the same the anonymous API gives: no `content:read` is needed.
- **What to do without an SEO value is the plugin's choice:** using the summary when the description is empty, the entry's image when the SEO image is, a length, a variant. Another SEO plugin may choose otherwise.

## Consequences

- A plugin's own collection gets SEO tags by adding the same group, with no dependency between plugins.
- A plugin that adds fields to another's collections (the "fields" extension point) is not needed for this; it stays future work.
- The bundled `seo` plugin (phase 4 step 5b) takes the meta description, Open Graph and the image from the core, which keeps the title, the canonical URL and the feed's link.

## Amendment (2026-12-16, phase 4 step 5b-2)

- **Declared keys:** each plugin declares in `plugin.json` the head keys it writes (ADR 0038). That is what lets the core know, without running its code, that two plugins would write the same tags.
- **Not the install order:** bundled plugins are installed first, so an SEO plugin the owner installs later would always lose to the bundled one, the opposite of what installing it means.
- **At activation:** when running plugins declare some of the same keys, the activation answers `headOverlap` with them and what both write (the narrower of each pair: `og:title` rather than `og:*`). The admin then activates with `overlap: "replace"`, which deactivates the others first (never a required plugin), or `overlap: "keep"`. A boot never asks: what was active stays active.
- **The latest activation wins:** when both stay active, a key belongs to the plugin an admin activated last; the other plugin's elements with that key are left out. The times live in `internal.pluginActivations` (not exported nor imported); a plugin never activated by an admin, as a bundled one at its first boot, comes last. Activating a plugin again makes it the latest.
- **System says it:** the notice `plugin_head_overlap` names both plugins, what they both write and which wins, for as long as both run.

## Amendment (2026-12-16, phase 4 step 5b-3)

- **The bundled `seo` plugin** (`@coreleaf/plugin-seo`, on by default, can be deactivated) writes the description and Open Graph with `render:head`, and declares `head: { meta: ["description", "og:*"] }`. Its policy is its own: the SEO group first, then the entry's summary (cut to about 160 characters) and image (the variant nearest 1200 px); the tagline on the front page and the index's page; a term's description; `article` for the index's entries.
- **The head data gains `label`:** the page's own label (an entry's title, a term's name, a listing's label; `null` on the front page). That is what the `<title>` starts with, so a plugin needs no `content:read` to title a page. An SEO plugin cannot change the `<title>` itself: that stays the core's.
- **The bundled plugin gives way to any SEO plugin an admin activates:** it is activated at boot, so it has no activation time, and activating another plugin that writes `og:*` or `description` offers to deactivate it in the same step.
- **Deactivated,** the pages keep the title, the canonical URL and the feed's link, and lose the description and Open Graph; the SEO groups' data is kept.
- **`@coreleaf/render` no longer exports** `shorten`, `plainText`, `DESCRIPTION_MAX_LENGTH`, `SeoImage` or `openGraphLocale`: the first two are in `@coreleaf/schema` (and `@coreleaf/plugin-kit`); the rest is the plugin's.
