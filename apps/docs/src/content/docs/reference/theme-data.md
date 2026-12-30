---
title: "Theme data"
description: "What a theme's Liquid templates see: every variable, its type and what it holds."
sidebar:
  order: 7
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`packages/schema/src/theme-data.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/schema/src/theme-data.ts), [`packages/core/src/liquid-theme.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/core/src/liquid-theme.ts), [`packages/render/src/liquid/filters.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/render/src/liquid/filters.ts), [`packages/render/src/liquid/engine.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/render/src/liquid/engine.ts). Do not edit it: change the source and run it again.
:::

A theme's templates see plain data, every name in snake_case: a field named `featuredImage` is `page.fields.featured_image`. A value marked `SafeHtml` is HTML the core rendered, printed as it is; everything else is escaped. `cms check` warns about a variable that is not here. See [ADR 0058](https://github.com/coreleaf-cms/coreleaf/blob/main/docs/adr/0058-liquid-templates-as-the-theme-format.md).

## Variables

| Variable | Type | What it is |
| --- | --- | --- |
| `site` | object | The site |
| `site.name` | string | The site's name |
| `site.tagline` | string or `nil` | Its tagline; `nil` when empty |
| `site.url` | string | Its address, without a trailing slash |
| `site.locale` | string | Its locale, a BCP 47 tag |
| `site.time_zone` | string | Its time zone, in which `\| date` shows dates |
| `site.logo` | object or `nil` | Its logo, from Settings › General; `nil` without one, or when its file is gone |
| `site.logo.url` | string | The original file's URL |
| `site.logo.src` | string | What `src` should be: the largest variant up to 1,280 px, or the original |
| `site.logo.srcset` | string or `nil` | The variants for `srcset`; `nil` without variants (`image_tag` writes both) |
| `site.logo.width` | integer or `nil` | The original's width; `nil` when unknown |
| `site.logo.height` | integer or `nil` | The original's height; `nil` when unknown |
| `site.logo.alt` | string | Its alternative text; empty when decorative or not given |
| `site.logo.mime` | string | Its type, such as `image/jpeg` or `application/pdf` |
| `site.logo.variants` | list of objects | Its variants of fixed widths, narrowest first; empty for a file that is not an image |
| `site.social` | list of objects | Its social links, from Settings › Social links, in their order; empty when none |
| `request` | object | The page being shown |
| `request.path` | string | The page's path, without its query |
| `page` | object or `nil` | The page's entry; `nil` on a listing |
| `page.id` | string | The entry's id |
| `page.collection` | string | Its collection's slug |
| `page.slug` | string | Its slug |
| `page.title` | string | Its title field's value, or its slug without one |
| `page.url` | string or `nil` | Its page's path; `nil` when its collection has no pages |
| `page.locale` | string | Its locale |
| `page.published_at` | string or `nil` | When it was published, as an ISO 8601 date in UTC; `\| date` shows it |
| `page.updated_at` | string | When it last changed, as an ISO 8601 date in UTC |
| `page.author` | object or `nil` | Who wrote it; `nil` when unknown |
| `page.author.name` | string | The author's display name, never the email |
| `page.summary` | string or `nil` | Its summary field, or the start of its text; `nil` without either |
| `page.summary_source` | `"field"`, `"text"` or `nil` | Where `summary` comes from: `field` when its editor wrote it, `text` when taken from its text |
| `page.image` | object or `nil` | Its featured image; `nil` without one |
| `page.image.url` | string | The original file's URL |
| `page.image.src` | string | What `src` should be: the largest variant up to 1,280 px, or the original |
| `page.image.srcset` | string or `nil` | The variants for `srcset`; `nil` without variants (`image_tag` writes both) |
| `page.image.width` | integer or `nil` | The original's width; `nil` when unknown |
| `page.image.height` | integer or `nil` | The original's height; `nil` when unknown |
| `page.image.alt` | string | Its alternative text; empty when decorative or not given |
| `page.image.mime` | string | Its type, such as `image/jpeg` or `application/pdf` |
| `page.image.variants` | list of objects | Its variants of fixed widths, narrowest first; empty for a file that is not an image |
| `page.fields` | object | Its public fields by name, in snake_case; each type's value is listed below |
| `page.terms` | object | Its terms by taxonomy slug, in its order: `page.terms.tags` |
| `page.created_at` | string | When it was created, as an ISO 8601 date in UTC |
| `page.body` | `SafeHtml` or `nil` | Its first rich text field, rendered; `nil` without one |
| `page.field_list` | list of objects | Its public fields in their collection's order, with their labels; its title field left out |
| `page.previous` | object or `nil` | The published entry of its collection and locale just before it by date; `nil` on the first, in a hierarchical collection and in a preview |
| `page.previous.id` | string | The entry's id |
| `page.previous.collection` | string | Its collection's slug |
| `page.previous.slug` | string | Its slug |
| `page.previous.title` | string | Its title field's value, or its slug without one |
| `page.previous.url` | string or `nil` | Its page's path; `nil` when its collection has no pages |
| `page.previous.locale` | string | Its locale |
| `page.previous.published_at` | string or `nil` | When it was published, as an ISO 8601 date in UTC; `\| date` shows it |
| `page.previous.updated_at` | string | When it last changed, as an ISO 8601 date in UTC |
| `page.previous.author` | object or `nil` | Who wrote it; `nil` when unknown |
| `page.previous.author.name` | string | The author's display name, never the email |
| `page.previous.summary` | string or `nil` | Its summary field, or the start of its text; `nil` without either |
| `page.previous.summary_source` | `"field"`, `"text"` or `nil` | Where `summary` comes from: `field` when its editor wrote it, `text` when taken from its text |
| `page.previous.image` | object or `nil` | Its featured image; `nil` without one |
| `page.previous.image.url` | string | The original file's URL |
| `page.previous.image.src` | string | What `src` should be: the largest variant up to 1,280 px, or the original |
| `page.previous.image.srcset` | string or `nil` | The variants for `srcset`; `nil` without variants (`image_tag` writes both) |
| `page.previous.image.width` | integer or `nil` | The original's width; `nil` when unknown |
| `page.previous.image.height` | integer or `nil` | The original's height; `nil` when unknown |
| `page.previous.image.alt` | string | Its alternative text; empty when decorative or not given |
| `page.previous.image.mime` | string | Its type, such as `image/jpeg` or `application/pdf` |
| `page.previous.image.variants` | list of objects | Its variants of fixed widths, narrowest first; empty for a file that is not an image |
| `page.previous.fields` | object | The fields its query names in `fields`, by name, valued as a page's (rich text is never one); empty otherwise |
| `page.previous.terms` | object | Its terms by taxonomy slug, in its order: `post.terms.tags`. In a listing, an `entries` query, `page.previous` and `page.next`; empty in a relation |
| `page.next` | object or `nil` | The published entry of its collection and locale just after it by date; `nil` on the last, in a hierarchical collection and in a preview |
| `page.next.id` | string | The entry's id |
| `page.next.collection` | string | Its collection's slug |
| `page.next.slug` | string | Its slug |
| `page.next.title` | string | Its title field's value, or its slug without one |
| `page.next.url` | string or `nil` | Its page's path; `nil` when its collection has no pages |
| `page.next.locale` | string | Its locale |
| `page.next.published_at` | string or `nil` | When it was published, as an ISO 8601 date in UTC; `\| date` shows it |
| `page.next.updated_at` | string | When it last changed, as an ISO 8601 date in UTC |
| `page.next.author` | object or `nil` | Who wrote it; `nil` when unknown |
| `page.next.author.name` | string | The author's display name, never the email |
| `page.next.summary` | string or `nil` | Its summary field, or the start of its text; `nil` without either |
| `page.next.summary_source` | `"field"`, `"text"` or `nil` | Where `summary` comes from: `field` when its editor wrote it, `text` when taken from its text |
| `page.next.image` | object or `nil` | Its featured image; `nil` without one |
| `page.next.image.url` | string | The original file's URL |
| `page.next.image.src` | string | What `src` should be: the largest variant up to 1,280 px, or the original |
| `page.next.image.srcset` | string or `nil` | The variants for `srcset`; `nil` without variants (`image_tag` writes both) |
| `page.next.image.width` | integer or `nil` | The original's width; `nil` when unknown |
| `page.next.image.height` | integer or `nil` | The original's height; `nil` when unknown |
| `page.next.image.alt` | string | Its alternative text; empty when decorative or not given |
| `page.next.image.mime` | string | Its type, such as `image/jpeg` or `application/pdf` |
| `page.next.image.variants` | list of objects | Its variants of fixed widths, narrowest first; empty for a file that is not an image |
| `page.next.fields` | object | The fields its query names in `fields`, by name, valued as a page's (rich text is never one); empty otherwise |
| `page.next.terms` | object | Its terms by taxonomy slug, in its order: `post.terms.tags`. In a listing, an `entries` query, `page.previous` and `page.next`; empty in a relation |
| `page.listing_url` | string or `nil` | The path of the page that lists its collection: `/` when the front page lists the site's index, the posts page, or the collection's archive; `nil` without one |
| `post` | object or `nil` | The same entry when it is a post (its collection is the posts' index); `nil` otherwise |
| `listing` | object or `nil` | `nil` on an entry's page |
| `listing.label` | string or `nil` | What it lists: an archive's collection, a term's taxonomy; `nil` for the posts |
| `listing.items` | list of objects | This page's entries |
| `listing.page` | integer | This page's number, from 1 |
| `listing.pages` | integer | How many pages there are |
| `listing.total` | integer | How many entries there are |
| `listing.previous_url` | string or `nil` | The previous page's path; `nil` on the first |
| `listing.next_url` | string or `nil` | The next page's path; `nil` on the last |
| `listing.pagination` | list of object with `number`, `url`, `current` or null | The pages to link: the first, the last and two around this one; `nil` for a gap. Empty with one page |
| `listing.filters` | list of objects | Its filterable fields, for a plain form that submits to `request.path` |
| `listing.reset_url` | string | Its path without filters |
| `term` | object or `nil` | `nil` but on a term's page |
| `term.name` | string | The term's name |
| `term.slug` | string | Its slug |
| `term.url` | string or `nil` | Its page's path |
| `term.taxonomy` | string | Its taxonomy's slug |
| `term.description` | string or `nil` | Its description; `nil` without one |
| `menus` | object | The theme's menu locations, by name: `menus.header`; empty when none is set |
| `settings` | object | The theme's settings, by name, as `theme.json` declares them |

The results of a template's own queries, declared in its `{% data %}` block, are there too, by the names the block gives them.

## Data block

A template's `{% data %}` block, first in the file, is one JSON object: each key is the name the template reads, each value a query, its kind as its first key. Names of fields are in snake_case. A template declares 10 queries at most, the layout as many, and one of them all may be paginated. `cms check` checks the block's shape; a field the site's collection does not have, or cannot filter on, makes the query empty, with a notice in Settings › System.

| Query | What it gives | Options |
| --- | --- | --- |
| `{ "entries": … }` | Published entries of a collection. `entries`: The collection | `limit`: How many; 10 by default, 100 at most; `order`: `by` (`published_at`, `title` or `position`, the manual order of a sortable or hierarchical collection) and `direction`; newest first by default; `terms`: Per taxonomy, terms' slugs: an entry with any of them; every taxonomy must match; `paginate`: Pages by `?page`; one paginated query per page; `expand`: Relation fields whose entries come along, by name; not expanded in turn; `fields`: Fields each entry carries as `fields.<name>`, valued as a page's: relations and terms come along; rich text never; `filters`: At most 8, each on another field; every one must match: see Filters below |
| `{ "entry": … }` | A published entry by slug, or `nil`. `entry`: The collection | `slug`: The entry's slug; `expand`: Relation fields whose entries come along, by name; not expanded in turn |
| `{ "entry": … }` | A published entry by id, or `nil`. `entry`: The collection | `id`: The entry's id; `expand`: Relation fields whose entries come along, by name; not expanded in turn |
| `{ "singleton": … }` | A singleton's values, or `nil`. `singleton`: The singleton | none |
| `{ "menu": … }` | The menu assigned to the location, or `nil`. `menu`: A menu location of the theme | none |
| `{ "terms": … }` | The terms of a taxonomy. `terms`: The taxonomy | none |

### Filters

An `entries` query's `filters`, each `{ "field": …, "op": … }` with the keys of its operator. `any`, `range` and `boolean` need a field marked filterable in the collection, as a listing's filters do ([ADR 0032](https://github.com/coreleaf-cms/coreleaf/blob/main/docs/adr/0032-url-email-location-fields-and-filters.md)). `"to": "page"` in a template that never shows an entry (`home`, `archive`, `taxonomy`, `404`, `500`) is refused by `cms check`.

| `op` | Keys | What matches |
| --- | --- | --- |
| `any` | `field`, `values` | A filterable select or term field holding any of `values`: options' values, terms' slugs |
| `range` | `field`, `min`, `max` | A filterable number or date field from `min`, up to `max`, or both |
| `boolean` | `field`, `value` | A filterable boolean field that is `value` |
| `relates` | `field`, `to` | A relation field, single or multiple, holding the entry `to` names: `"page"`, the entry the page shows (none on a listing: the query is empty), or `{ "slug": … }` or `{ "id": … }` of its collection |

## The error page

`templates/500.liquid`, when a theme has one, is the page a failed render answers with. It receives far less than a page: when a page failed because of its own data, its error page cannot depend on that data. So it gets no `page`, `listing`, `menus` nor `settings`, its `{% data %}` block is never run, no layout wraps it, and an island in it never mounts. `cms check` warns of any other variable it reads, also through a part's parameters. If it fails too, the core's own 500 answers.

| Variable | Type | What it is |
| --- | --- | --- |
| `site` | object | The site: its name, tagline, address, locale and time zone only |
| `site.name` | string | The site's name |
| `site.tagline` | string or `nil` | Its tagline; `nil` when empty |
| `site.url` | string | Its address, without a trailing slash |
| `site.locale` | string | Its locale, a BCP 47 tag |
| `site.time_zone` | string | Its time zone, in which `\| date` shows dates |
| `error` | object | What went wrong |
| `error.status` | integer | The HTTP status, such as 500 |

## Images

`page.image`, a media field and an image node's `image` are all this. `{{ image | image_tag }}` writes it as an `<img>`; `{{ image | image_url: 640 }}` gives one of its addresses.

| Variable | Type | What it is |
| --- | --- | --- |
| `image.url` | string | The original file's URL |
| `image.src` | string | What `src` should be: the largest variant up to 1,280 px, or the original |
| `image.srcset` | string or `nil` | The variants for `srcset`; `nil` without variants (`image_tag` writes both) |
| `image.width` | integer or `nil` | The original's width; `nil` when unknown |
| `image.height` | integer or `nil` | The original's height; `nil` when unknown |
| `image.alt` | string | Its alternative text; empty when decorative or not given |
| `image.mime` | string | Its type, such as `image/jpeg` or `application/pdf` |
| `image.variants` | list of objects | Its variants of fixed widths, narrowest first; empty for a file that is not an image |

## Field values

What each field type gives in `page.fields`.

| Field type | Value |
| --- | --- |
| `text` | a string |
| `url` | a string, only an address a link may take (`http(s)`, `mailto:`, a path); `nil` otherwise |
| `email` | a string, only one `mailto:` may take; `nil` otherwise |
| `richText` | `SafeHtml`, printed as it is |
| `number` | a number |
| `boolean` | `true` or `false` |
| `date` | an ISO 8601 string in UTC (`date` mode: `YYYY-MM-DD`); `\| date` shows it |
| `select` | an object with `value` and `label`; a list of them when multiple |
| `relation` | an entry summary; a list when multiple; `nil` when not published |
| `media` | an image (see above); a list when multiple; `nil` when missing |
| `term` | a term; a list when multiple |
| `location` | an object with `lat`, `lng`, `address` and `map_url` (`nil` when not a safe link) |
| `group` | an object of its subfields; a list of them when multiple |

## Rich text nodes

A theme renders a core node itself with `parts/blocks/<type>.liquid`, which sees `node.type`, `node.attrs` and `node.content` (its children, already rendered, as `SafeHtml`).

| Node | `node.attrs` |
| --- | --- |
| `paragraph` | none |
| `heading` | `level`: 1 to 6 |
| `bulletList` | none |
| `orderedList` | `start`: The first number; `nil` for 1 |
| `listItem` | none |
| `blockquote` | none |
| `codeBlock` | `language`: Its language; `nil` without one |
| `horizontalRule` | none |
| `hardBreak` | none |
| `image` | `image`: The image; `nil` when its media is missing; `alt`: Its own alternative text, or the image's; empty when decorative |
| `embed` | `url`: The video's URL, YouTube or Vimeo |

## Tags

A theme may use these tags: `#`, `assign`, `block`, `break`, `capture`, `case`, `comment`, `continue`, `cycle`, `data`, `decrement`, `echo`, `for`, `if`, `increment`, `island`, `layout`, `liquid`, `raw`, `render`, `tablerow`, `unless`. `data` declares the template's queries, in strict JSON, at its start; `island` mounts one of the theme's islands, with the props `theme.json` declares. `include` is refused: it shares every variable with the part, where `render` passes only what it is given.

## Filters

LiquidJS's standard filters, except `raw`, and the core's, which replace any of the same name:

| Filter | What it does |
| --- | --- |
| `asset_url` | `{{ "./img/logo.svg" \| asset_url }}`: a file of the theme's assets, named as theme.json `assets` lists it (with its `./`), or nothing when it is not listed. |
| `date` | `{{ post.published_at \| date }}`: the date in the site's locale and time zone, never the server's. The first argument is the date's style (`long` by default, `full`, `medium` or `short`), the second the time's, which adds the time. Anything that is not a date prints nothing. |
| `image_tag` | `{{ post.image \| image_tag: sizes: "(min-width: 48rem) 42rem, 100vw", class: "cover" }}`: an `<img>` with its `src`, `srcset`, `sizes`, size and alternative text, lazy unless `loading: "eager"`. Named options: `sizes` (`100vw` by default), `class`, `alt` (the image's own by default), `loading`, `fetchpriority` (`high`, `low` or `auto`: the page's main image is `high`, and then eager unless `loading` says otherwise). Every value is escaped; nothing for what is not an image. |
| `image_url` | `{{ post.image \| image_url }}`: the image's `src`. With a width (`image_url: 640`), the narrowest variant at least that wide, else the widest there is. Nothing for what is not an image. |
| `number` | `{{ row.value \| number: row.decimals }}`: a number in the site's locale, grouped from five digits only (a year stays 2026). With decimals, exactly that many: a price keeps its zeros. A decimal string is formatted without going through a float; anything else prints nothing. |
| `t` | `{{ "footer.rights" \| t: year: 2026 }}`: the theme's string in the site's locale, then its language, then the theme's default locale; the key itself when none has it. Named arguments fill `{name}` placeholders, once. |

## Limits

Past a limit, the page answers with the theme's `templates/500.liquid`, or the core's 500, and the log names the template and the limit.

| Limit | Value | What it bounds |
| --- | --- | --- |
| `parseLimit` | 1 000 000 | Characters per parse: a template and the parts and layouts it uses. |
| `renderLimit` | 250 | Milliseconds per render: rendering is synchronous and blocks the event loop. |
| `memoryLimit` | 10 000 000 | LiquidJS's own units: the lengths of the strings and arrays it builds. |
