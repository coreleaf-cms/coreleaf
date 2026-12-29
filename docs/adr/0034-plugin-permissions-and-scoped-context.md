# 0034. Plugin permissions: a closed vocabulary and the scoped context

- Status: Accepted
- Date: 2026-12-13
- Amends: [0004](0004-plugins-with-declared-permissions-and-two-trust-levels.md)

## Context

ADR 0004 listed seven coarse permissions (`content:read`, `content:write`, `media:read`, `media:write`, `settings:read`, `settings:write`, `http:fetch`) and left finer scopes, such as per-collection permissions and `http:fetch` host lists, to later phases. The phase 4 extension points (routes, forms, webhooks, jobs, the render's head, admin pages, the visitor-dependent cache) each give a plugin a new power that a site owner must be able to see before installing it.

## Decision

### The vocabulary

A closed list in `@coreleaf/schema`, without wildcards. Anything not declared is denied.

| Permission                                 | Grants                                                           |
| ------------------------------------------ | ---------------------------------------------------------------- |
| `content:read` with a list of collections  | Reading entries of those collections through the core's services |
| `content:write` with a list of collections | Creating, changing and deleting entries of those collections     |
| `media:read`, `media:write`                | The media library                                                |
| `tables`                                   | The plugin's own declared tables (ADR 0035), and nobody else's   |
| `settings`                                 | The plugin's own settings and secrets (ADR 0039)                 |
| `api:routes`                               | API routes under `/api/plugins/<plugin>/` (ADR 0038)             |
| `forms:public`                             | Public form routes (ADR 0038, ADR 0040)                          |
| `webhooks:incoming`                        | Incoming webhooks (ADR 0040)                                     |
| `http:fetch` with a list of hosts          | Outgoing requests to those hosts only (ADR 0040)                 |
| `jobs`                                     | Scheduled jobs (ADR 0041)                                        |
| `render:head`                              | Adding to the `<head>` of public pages (ADR 0038)                |
| `redirects`                                | Redirect rules for paths of the public site (ADR 0038)           |
| `admin:ui`                                 | Admin pages, slots and block editors (ADR 0037)                  |
| `cache:visitor`                            | Declaring a visitor-dependent cache dimension (ADR 0042)         |

- `http:fetch` without a list of hosts is refused, and so are a permission outside the vocabulary and a content permission without collections.
- Blocks need no permission of their own: they are declared in the manifest and only render what their attrs hold.
- `settings:read` and `settings:write` of ADR 0004 become `settings`, scoped to the plugin's own keys. Reading the core's settings is not a plugin permission; the context gives every plugin the site's public data (name, locale, base URL).

### The scoped context

- Each plugin gets a context built from its manifest. It holds only the services its permissions grant, already scoped, for example an entries service limited to its declared collections.
- Plugins never receive the database, the core's internals or another plugin's context. Their tables are reached through a repository the core builds from their declaration (ADR 0035).
- A call outside the permissions fails with a permission error that names the permission.
- New permissions in an update wait for an admin's approval (ADR 0004). A wider list of collections or hosts counts as a new permission.

## Amendment (2026-12-14, phase 4 step 3h): `redirects`

The owner added `redirects` to the vocabulary. A redirect takes over paths of the site, a different risk from adding tags to the head, so it is not folded into `render:head`. `context.redirects` needs it; its denial is in the coverage test.

## Amendment (2026-12-15, phase 4 step 3j)

`admin:pages` is renamed `admin:ui`: it grants pages, slots and block editors (ADR 0037), and no plugin used the old name. The admin says "Adds screens and panels to the admin, which run with your session". It is checked when `plugin.json` is read: admin code without it makes the plugin unusable.

## Consequences

- The install screen can list in plain words what a plugin may do: which collections, which hosts, whether it adds public routes or changes the page's head.
- Adding an extension point means adding a permission, a contract change in `@coreleaf/schema`.
- As ADR 0004 says, these permissions protect the CMS's APIs, not the system: an in-process plugin has full access to Node. The install screen says so (ADR 0044).

## Amendment (2026-12-15, phase 4 step 4d: content types)

- **`content:define`**, scoped: `{ "slugs": [...] }` lists exactly the collections, taxonomies and singletons the plugin's `plugin.json` declares; a missing or extra slug refuses the manifest. In words: "Create its own content types: products, orders".
- It is orthogonal to `content:read` and `content:write`: reading and writing its own collections still needs them, with those slugs. Nothing is granted implicitly.

## Amendment (2026-12-16, phase 4 step 5c-1): `render:csp`

- **`render:csp`**, scoped by directive to the settings that give origins: `{ "img-src": ["tileUrl"] }`. Only `img-src` and `connect-src`. It lists exactly what the plugin's blocks declare in `csp`, checked when `plugin.json` is read (ADR 0049). In words: "Let visitors' browsers load images or data from the addresses you set in its settings".
- A scope's items, for the admin and for approvals, are given by `permissionScope` in `@coreleaf/schema`: collections, slugs, hosts, or `directive setting` pairs.

## Amendment (2026-12-16, phase 4 step 5c-2): the site's public data

- The site's public data reaches plugins as `PluginSite` in `@coreleaf/plugin-kit`: its name, tagline, base URL, locale and **`mapLinkTemplate`** (the core's `maps.urlTemplate`, the "View on map" link of ADR 0032). It is what every public page already shows, so it needs no permission.
- A block's `load` receives it as `ctx.site`, as templates receive `site`. A block that shows a place links it with `mapUrl(ctx.site.mapLinkTemplate, place)`, the same link as the theme's.

## Amendment (2026-12-20, phase 4 step 5d-1): `http:fetch` with the host of a setting

- **`http:fetch` may take its one host from a setting:** `{ "hosts": { "setting": "webhookUrl" } }`, a `text` or `url` setting of the plugin, for an address the site's owner chooses (a form's webhook). Its scope, for the admin and approvals, is `setting <name>`: changing from hosts to a setting, or to another setting, asks for approval again.
- **The setting takes only an `https:` address on a plain host** (`cspSource` of ADR 0049: no IP, `localhost`, port, credentials or wildcard), since what it receives may be personal data; the settings service refuses another value with `invalid_fetch_address`, and the default is checked in the manifest. An empty value reaches nothing.
- **The request:** the host is read from the settings' snapshot for each request; the plugin reaches only that host, over `https:` only, and every check of step 3f still applies: the address resolved, checked public and pinned, each redirect checked again.
- **The admin says:** "Send data to the address you set in its settings".

## Amendment (2026-12-20, phase 4 step 5d-2): links to public pages

- **`context.links.entryPath(id)`, with no permission:** the public path of an entry that is published, outside the trash and of a collection served now (`/` for the front page), else `null`. It is public data, as a menu's link is. A plugin stores an entry's id and asks for its path when it needs it, so it never stores a free URL (the forms plugin's success page: no open redirect). An id that is not a UUID is answered `null` without a query.

## Amendment (2026-12-22, ADR 0059): `mail:send`

- **`mail:send`** (`true`): `context.mail.send` queues a message from the site's address, through the core's mail service (ADR 0059). The admin describes it as "Send email from your site's address to any address": the core cannot check where a plugin takes its recipients from, so the permission says what it allows at most. The core limits what it can: a closed message (bare recipients, one-line subject, plain text, an optional reply-to), the site's sender, no headers, and an hourly limit per plugin.
