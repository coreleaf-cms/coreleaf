# @coreleaf/plugin-sections

A bundled plugin: blocks for building pages, inserted in the rich text editor.

- **Hero** (`sections/hero`): a heading, a short text, an image of the library and a link.
- **Features** (`sections/features`): a heading and up to 12 items, each with a title and a text.
- **Call to action** (`sections/cta`): a heading, a text and one button, filled or outlined.

It ships with the CMS and is active on new sites and on sites upgraded to a version that includes it. An administrator can deactivate it in **Plugins**: the blocks stay in the documents, are not shown on the site, and show again when it is activated ([ADR 0036](../../docs/adr/0036-blocks-and-sections.md), [ADR 0045](../../docs/adr/0045-bundled-plugins-and-upgrading-existing-sites.md)). It has no tables and asks for no permissions.

## Markup and styles

Each block is a `<section class="sections-block sections-<block>">` with an `h2` (the page's title is its `h1`); features are a list whose items have an `h3`. Its stylesheet is linked only on pages that use one of its blocks, before the theme's styles, and takes colours and spaces from the theme's tokens with fallbacks that meet WCAG 2.2 AA. A theme restyles the blocks with the same classes.

It is also an example of a plugin: a static `plugin.json` that declares the blocks and their attrs, and a module (`definePlugin`) that renders them with Preact. It imports only `@coreleaf/plugin-kit` and `preact`; `pnpm lint` checks it.
