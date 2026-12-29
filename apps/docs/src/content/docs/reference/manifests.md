---
title: "Manifests"
description: "The JSON Schemas of plugin.json and theme.json."
sidebar:
  order: 6
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`packages/schema/src/manifest.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/schema/src/manifest.ts). Do not edit it: change the source and run it again.
:::

A plugin's `plugin.json` and a theme's `theme.json` are read and checked before any of their code runs. Their JSON Schemas, generated from the same Zod schemas the CMS checks them with, let an editor complete and check them as you type:

- [`plugin.schema.json`](/coreleaf/schemas/plugin.schema.json)
- [`theme.schema.json`](/coreleaf/schemas/theme.schema.json)

Both ship inside the `coreleaf` package, in `schemas/`, at the version the site runs: point the file's `$schema` at that copy, which works offline. From a theme in a site's `themes/my-theme/`:

```json
{ "$schema": "../../node_modules/coreleaf/schemas/theme.schema.json" }
```

The addresses above are for a theme or plugin with no site at hand. The CMS ignores the key. A JSON Schema cannot say everything the CMS checks (a setting's default within its own bounds, a permission's scope matching what the blocks declare): `cli check` runs every check.

## A plugin's icon

`icon` in `plugin.json` names how the Plugins screen shows it, from these icons of [lucide](https://lucide.dev/icons/). Any other name shows `plug`, and `cli check` warns:

`plug`, `puzzle`, `list`, `list-checks`, `form-input`, `map-pin`, `map`, `file-text`, `newspaper`, `layout-template`, `layout-grid`, `search`, `mail`, `message-square`, `megaphone`, `share-2`, `calendar`, `clock`, `image`, `images`, `video`, `music`, `shopping-cart`, `credit-card`, `users`, `user`, `shield`, `lock`, `bell`, `chart-bar`, `globe`, `link`, `code`, `database`, `cloud`, `zap`, `settings`, `star`, `heart`, `tag`, `bookmark`, `book-open`.
