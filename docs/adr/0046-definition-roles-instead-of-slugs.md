# 0046. Definition roles instead of slugs

- Status: Accepted
- Date: 2026-12-16

## Context

Phase 4 task 5 rewrites `pages` and `posts` as bundled plugins (ADR 0045). The core named them: Reading offered only entries of `pages` as front page and posts page, the front page and the posts page listed `posts`, `/feed.xml` served `posts`, the template hierarchy gave `pages` the `page` templates, and `og:type: article` was for `posts`. A core that names a plugin's slugs is a private API: a Commerce or a landing pages plugin could never take those places.

## Decision

- **Roles declared by a collection's definition**, read by the core instead of slugs:
  - `frontPage: true`: its entries may be chosen in Reading as the front page and as the posts page. Several collections may have it.
  - `index: true`: the site's index. The front page showing the index, the posts page and `/feed.xml` list it. At most one _served_ collection has it (ADR 0044): a second one is refused with `index_taken`, naming the collection that has it, at boot, when created in the admin, and when a plugin is activated (before its `activate` runs). An installed but inactive plugin's index does not count.
  - Without a served index, the front page and the posts page show an empty listing, `/feed.xml` is a 404 and the `<head>` has no feed link.
  - An index cannot have an archive: its listing is the posts page.
- **`templates: "page" | "single"`**, default `single`: the hierarchy an entry renders with, after its named template (`page` → `index`, or `single-<slug>` → `single` → `index`). It is not a role: no uniqueness, no effect on Reading. A collection that can be the front page keeps its own templates. `pages` declares `page`.
- **The template targets are renamed by role**, a breaking change of `@coreleaf/render` and `@coreleaf/plugin-kit` while in 0.x, without aliases: `posts-page` is `index-page`, the front page's `shows: "posts"` is `shows: "index"`, and the front page and entry targets carry `collection` and `templates`. The template names of `theme.json` do not change. `cms check` and the loading of a theme refuse server code that still compares the old names, with the file, line, column and the new name; the theme is not imported.
- **The stored value of `reading.frontPage` showing the index stays `posts`** (`FRONT_PAGE_INDEX`), so no site migrates a setting.
- **`og:type: article`** is for the index's entries until the `seo` plugin decides it.
- **`scripts/check-boundaries.ts` refuses the literals `"posts"`, `"pages"`, `"categories"` and `"tags"`** in the code of `packages/core`, `packages/render` and `apps/server`, outside tests, comments and an explicit list of files with their reason: `built-ins.ts` (the definitions the bundled plugins adopt, and `posts.permalink`) and `package-check.ts` (it names the renamed targets).

## Consequences

- Any plugin can provide the site's index or front page entries, and the core serves them as it serves `pages` and `posts`.
- Two plugins cannot both be the index; the second is told which collection has the role.
- Themes that branched on `posts-page` must rename it; the check says how.
- The Reading screen offers entries of every served collection with `frontPage`, choosing the content type first when there are several.
- The roles, like `isServed`, are read from each process's memory.

## Amendment (2026-12-16, phase 4 step 5b-1)

- **Field roles:** a collection may declare `fieldRoles: { summary?: "<text field>", image?: "<media field>" }`. Each names a top-level public field of that type; anything else is refused at that path.
- **The convention is the default:** without a declaration, a `text` field named `excerpt` (`SUMMARY_FIELD`) is the summary and a `media` field named `featuredImage` (`IMAGE_FIELD`) the image, when they exist with that type and are public. Both names are exported from `@coreleaf/schema`. The definitions of pages and posts do not change.
- **One function decides them:** `entryPreview` in `@coreleaf/core` gives an entry's `summary` (the summary field's value whole; else the plain text of the first public rich text field, cut at a word to 500 characters), its `summarySource` (`"field"` or `"derived"`) and its `image` (the published media item, with every variant). The feed, the data of templates (`entry.preview` and each listed entry's) and the data of `render:head` use it. It gives data, not presentation: shortening to 160 characters and picking the 1200 px variant are the policy of the head of public pages, which moves to the `seo` plugin (ADR 0048).
- **The feed** gives the whole summary: an entry without an excerpt now shows up to 500 characters of its text instead of 160.
- **The base theme** reads `entry.preview`: its listings show the summary when it is the field's (as they showed the excerpt), and its entries the image.
- `plainText` and `shorten` move to `@coreleaf/schema`; `@coreleaf/render` still exports them.

## Amendment (2026-12-16, phase 4 step 5b-4)

- **`/` with nothing to show:** when Reading's front page is not a served, published entry and no collection is the site's index (a landing site with `posts` deactivated), `/` is a 404 with the theme's 404 template, never a 500. Only 200s enter the page cache, so it is not cached.
- **The notice `front_page_missing`** ("Your site has no front page: choose one in Reading") shows in System and in Reading. It is computed at boot and again after each change of plugins, settings, entries or definitions (`frontPageNotices`).
- **The posts page without an index** shows its own content, as a normal page.
- **Deactivating a plugin** (`deactivationPlan`) now also gives the paths of its collections and taxonomies, which stop being served, and the route says whether `/` would be left empty (`rolesWithout`). The dialog lists the addresses that stop working and, when `/` would be empty, offers a page as the front page in the same step: it saves Reading first, then deactivates; if the deactivation fails, the new front page stays (a valid state) and the dialog says so. "Deactivate anyway" leaves `/` a 404 with the notice.
