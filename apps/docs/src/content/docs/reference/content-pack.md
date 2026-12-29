---
title: "Content pack"
description: "The JSON Schema of a starter's sample content, content.<locale>.json."
sidebar:
  order: 8
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`packages/schema/src/content-pack.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/schema/src/content-pack.ts). Do not edit it: change the source and run it again.
:::

A content pack is a starter's sample content: a `content.<locale>.json` per language and the media files beside it, loaded once into an empty site through the core's services. Its JSON Schema, generated from the same Zod schema the CMS checks it with:

- [`content-pack.schema.json`](/coreleaf/schemas/content-pack.schema.json)

It ships inside the `coreleaf` package, in `schemas/`. From a site's `content/` folder:

```json
{ "$schema": "../node_modules/coreleaf/schemas/content-pack.schema.json", "version": 1 }
```

Version `1` is closed: an unknown key is an error, and any change is a new version. The schema checks what the file says on its own; which value is a reference (a relation, a media field, a block's attr, a theme setting) follows the site's definitions, checked when the pack loads.

## Entry statuses

`draft`, `review`, `published`, `archived`. Never `scheduled`, and a `publishedAt` never in the future.

## Settings

The core's settings a pack may set, beside the active theme's own (`theme.settings.<theme>.<name>`):

- `reading.frontPage`
- `reading.postsPage`
- `reading.perPage`
- `site.tagline`
- `site.logo`
- `site.icon`

## Limits

| Limit | Value | What it bounds |
| --- | --- | --- |
| `bytes` | 5,242,880 | Bytes of a `content.<locale>.json` file. |
| `entries` | 1,000 | Entries of the pack, every collection's. |
| `terms` | 500 | Terms of the pack, every taxonomy's. |
| `media` | 200 | Media files of the pack. |
| `menus` | 20 | Menus of the pack, one per location. |
| `menuItems` | 200 | Items of one menu, nested ones included: the core's own limit. |
| `singletons` | 100 | Singletons of the pack. |
| `path` | 512 | Characters of a file's path. |
| `alt` | 500 | Characters of a media item's alt text. |
| `description` | 1,000 | Characters of a term's description. |
