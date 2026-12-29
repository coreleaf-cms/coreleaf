# @coreleaf/theme-base

The CMS's default theme, written in Liquid ([ADR 0058](../../docs/adr/0058-liquid-templates-as-the-theme-format.md)). It has no code to build: the core reads its files and renders them.

It is the complete reference of a theme: every level of the template hierarchy, a named template, two menu locations, a list of fields for any collection, listing filters that work without JavaScript, pagination, translations and an island. The theme handbook in the developer docs (`apps/docs`) teaches writing one from the start.

## Its files

```
themes/base/
  theme.json              the manifest: tokens, fonts, menu locations, named templates, islands, assets
  styles.css              the styles, on the theme's tokens
  layout.liquid           around every template: the skip link, the header and its menu, <main>, the footer
  templates/
    index.liquid          whatever no other template takes
    home.liquid           the posts' index
    archive.liquid        a collection's archive
    taxonomy.liquid       a term's page
    single.liquid         an entry of a collection without a template: its fields
    single-posts.liquid   a post
    page.liquid           a page
    pages/full-width.liquid   the named template "Full width" of pages
    404.liquid            a page that is not found
  parts/                  what the templates render: {% render "entry-meta", entry: post %}
  locales/en.json, es.json    the theme's strings, for the t filter
  islands/menu-toggle.js  the header menu's island on small screens
```

## The header menu

On small screens the header menu is a native `<details>`, folded from the first paint and usable without JavaScript. The `menu-toggle` island only improves it: Escape closes it and returns the focus to its summary, and a click outside or on a link closes it. If the island's script never loads, the menu still works.

## Checking it

```sh
pnpm --filter coreleaf cli check --upload themes/base
pnpm --filter @coreleaf/theme-base test
```

The tests compile the theme with the core's engine and render its templates on data built as the render pipeline builds it.
