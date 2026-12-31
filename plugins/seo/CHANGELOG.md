# @coreleaf/plugin-seo

## 0.6.1

### Patch Changes

- @coreleaf/plugin-kit@0.6.1

## 0.6.0

### Patch Changes

- 058f8ed: Image variants are WebP, with one at the image's own width up to 1,920 px; `src` and `srcset` list variants only, link previews never get a WebP, and `cms media process` regenerates the variants of the older recipe.
- e8eb451: A plugin can declare an `icon` in `plugin.json`, a name from the list of lucide's icons the CMS draws; `cms check` warns of one it does not have. The Plugins screen shows it on each plugin, with the version beside the name, the state as a badge, permissions grouped with their full text under "View details", the rarer actions and uninstalling in a "…" menu, filters, and uploads in a modal.
- Updated dependencies [afd868f]
- Updated dependencies [a859970]
- Updated dependencies [782be06]
- Updated dependencies [97e58d7]
- Updated dependencies [7433696]
- Updated dependencies [321ddc9]
  - @coreleaf/plugin-kit@0.6.0

## 0.2.0

### Minor Changes

- 6c96182: The description and Open Graph of public pages move, unchanged, to the bundled `seo` plugin, on by default and replaceable by another SEO plugin (ADR 0048). The core keeps the title, the canonical URL and the feed's link. The head data of `render:head` gains `label`. Breaking (0.x): `@coreleaf/render` no longer exports `shorten`, `plainText`, `DESCRIPTION_MAX_LENGTH`, `SeoImage` or `openGraphLocale`, and `SeoHead` holds only `canonical` and `feed`; a plugin may now write `description`.

### Patch Changes

- Updated dependencies [0ad7a9d]
- Updated dependencies
- Updated dependencies [d3fd9af]
- Updated dependencies [4bc7ab0]
- Updated dependencies [c4b074c]
- Updated dependencies [941878c]
- Updated dependencies
- Updated dependencies [6382a65]
- Updated dependencies [632c568]
- Updated dependencies [740e49a]
- Updated dependencies [79ae2a1]
- Updated dependencies [940a76e]
- Updated dependencies [93d0c66]
- Updated dependencies [2213e28]
- Updated dependencies [a1196fd]
- Updated dependencies [45c9cff]
- Updated dependencies [713dc5c]
- Updated dependencies [6c96182]
- Updated dependencies [808ef4d]
  - @coreleaf/plugin-kit@0.4.0
