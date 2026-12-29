---
title: "Settings"
description: "The core's site settings, their types and defaults."
sidebar:
  order: 3
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`packages/core/src/settings.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/core/src/settings.ts), [`packages/schema/src/settings.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/schema/src/settings.ts). Do not edit it: change the source and run it again.
:::

The site's settings are changed in the admin, or set in `cms.config.ts` under `settings`, which locks them. Plugins add their own, as `plugin.<package name>.<name>`. See [ADR 0010](https://github.com/coreleaf-cms/coreleaf/blob/main/docs/adr/0010-config-as-versionable-files.md) and [ADR 0025](https://github.com/coreleaf-cms/coreleaf/blob/main/docs/adr/0025-settings-and-encrypted-secrets.md).

| Setting | Type | Default | What it is |
| --- | --- | --- | --- |
| `siteName` | string | set by the installer | The site's name, set by the installer (ADR 0024). |
| `site.tagline` | string | `""` | A short line about the site: the feed's description, the description of the front page and the posts' index, and the front page's `<title>`. Default: `""`, none. |
| `site.timeZone` | string | `"UTC"` | The time zone the theme's dates are shown in (ADR 0058). Default: `UTC`. |
| `site.logo` | string or null | `null` | The site's logo: a media item of the library, an image (ADR 0058, amended). Default: `null`. |
| `site.icon` | string or null | `null` | The site's icon: a media item of the library, an image, best square and at least 512 pixels; the core makes the favicon and the home-screen icons from it (ADR 0027, amended). Default: `null`. |
| `site.social` | list of object with `network`, `url`, `label` | `[]` | The site's social links, in the admin's order (ADR 0058, amended). Default: none. |
| `defaultLocale` | string | `"en"` |  |
| `enabledLocales` | list of string | `["en"]` |  |
| `media.maxBytes` | integer | `10485760` | Largest upload, in bytes (ADR 0015). Default: 10 MB. |
| `media.allowedMimeTypes` | list of `"image/jpeg"`, `"image/png"`, `"image/gif"`, `"image/webp"`, `"image/avif"`, `"application/pdf"` | `["image/jpeg","image/png","image/gif","image/webp","image/avif","application/pdf"]` | Accepted upload types. Default: all of `MEDIA_MIME_TYPES`. |
| `media.pdfDisposition` | `"attachment"`, `"inline"` | `"attachment"` | `attachment` (default) downloads PDFs; `inline` shows them in the browser. |
| `reading.frontPage` | `"posts"` or string | `"posts"` | What `/` shows (ADR 0027): `posts` (default), the posts' index, or the id of a page. |
| `reading.postsPage` | string or null | `null` | The page that shows the posts' index when the front page is a page; `null`: none. |
| `reading.perPage` | integer | `10` | Entries per page of a listing (posts' index, archives, terms). Default: 10. |
| `reading.discourageSearchEngines` | boolean | `false` | Every page says `noindex`, and `robots.txt` disallows everything. Default: `false`. |
| `maps.urlTemplate` | string | `"https://www.openstreetmap.org/?mlat={lat}&mlon={lng}#map=16/{lat}/{lng}"` | The "View on map" link of `location` values. Default: OpenStreetMap. |
| `theme.active` | string | `"@coreleaf/theme-base"` | The active theme's package name (ADR 0026). Default: the base theme. Needs `theme:manage`. |
