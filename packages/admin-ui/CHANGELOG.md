# @coreleaf/admin-ui

## 0.6.1

No changes in this release.

## 0.6.0

### Minor Changes

- 04b27ea: New tokens for the admin's redesign: raised surface, strong border, the three texts, the accent and its uses (link, focus ring), the states' texts and subtle backgrounds, type sizes, a 4 px spacing scale, and the controls' and cards' radii. Each color is a `light-dark()` pair, following the system's theme or `data-theme` on `<html>`. Today's token names stay, as aliases: plugins built before follow both themes.
- 57f3ef3: The patterns of lists: `Table` and its parts, `Badge`, `RowActions` (a row's "…" menu), `ConfirmDialog`, `Sheet` and `EmptyState`. `Sheet` and `ConfirmDialog` give the focus back to what opened them.

### Patch Changes

- 3af3bdc: The accent is the purple of the CoreLeaf logo: `#353583` on light, `#7C78E8` on dark, where the primary button's text is dark. Links and the focus ring follow, each at a tone that passes AA.
- 19cd420: The final CoreLeaf logo: in the sidebar (the symbol alone in the rail), on sign-in and in the installer, light or dark with the admin's theme, and as the admin's favicon. `dark:` follows the admin's theme, the system's or the one chosen.
- 76f7323: The primary button uses the accent token and its hover color.
- 52fddeb: The tarballs leave out the "development" condition, which pointed at sources no tarball holds, and `@coreleaf/admin-ui`'s leaves out its tests.

## 0.3.0

### Minor Changes

- 4e83a5f: Plugins add admin pages (ADR 0037): precompiled ES modules declared in `plugin.json` (`admin`, with the `admin:ui` permission, renamed from `admin:pages`), checked at install and by `cms check` (only the shared names and their own modules; no bundled React or ReactDOM), served with the plugin's files, and loaded lazily at `/admin/plugins/<plugin>/<page>` through the admin's import map, which shares React, `react/jsx-runtime`, ReactDOM and `@coreleaf/admin-ui`. Plugins also add panels to slots (`entry.sidebar`, `dashboard`, `plugin.settings`) and their own editors for their blocks, which fall back to the generated form when they fail.

## 0.2.0

### Minor Changes

- 44438c5: The labels of `theme.json` can be translated for the admin. The base theme offers "Full width" for pages.
  - **Labels:** named templates, menu locations, fonts and tokens (`tokenLabels`, new) share one label schema with optional `translations` by locale. The admin shows each label in its own language, with `themeLabel` of `@coreleaf/admin-ui`.
  - **Base theme:** "Full width" (es "Ancho completo") renders a page at the site's wide width. Every label of the theme is in English and Spanish.

## 0.1.0

### Minor Changes

- 02e2d06: New package: admin components on Radix (`Button`, `Input`, `Label`, `Card`, `Dialog`, `DropdownMenu`, `MoveButtons`), design tokens as `--cms-*` CSS custom properties, and typed translation catalogs on `Intl` that plugins can register (`registerMessages`, `useTranslate`, `resolveAdminLocale`).
- c3013c6: The editor's toolbar is one row of icons with tooltips and shortcuts, a block type menu and an "Insert" menu; what does not fit moves to "More". `@coreleaf/admin-ui` adds `Toolbar`, `Tooltip` and checkbox and radio menu items.
- 293dcdc: The settings screen has sections with their own address, an unsaved-changes bar, permalinks in plain language with a custom pattern builder, one searchable "Site language" field and file types as checkboxes. `@coreleaf/admin-ui` adds `Combobox`. Saving settings asks once for every change of published content.

### Patch Changes

- 0e8bd4a: Forms generated from the schema: the admin edits the entries of any collection and any singleton, runtime ones included, with an input for every field type and the server's own checks. `MoveButtons` keeps the focus on the item that moved. `issuesFromZod` reads a missing select option (`invalid_value`) as `required`.
- 69e5414: Breaking in `@coreleaf/schema`: the plugin and theme manifests (`PluginManifestSchema`, `ThemeManifestSchema`, `PERMISSIONS` and their parts) are exported from `@coreleaf/schema/manifests`, not from the main entry, so code that does not read manifests does not load `semver`. `@coreleaf/schema`, `@coreleaf/sdk` and `@coreleaf/admin-ui` declare `sideEffects`. The admin loads every screen but the shell, sign-in and the dashboard lazily, and its build fails when the initial chunk is over budget.
