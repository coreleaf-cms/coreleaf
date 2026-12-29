# @coreleaf/plugin-posts

Bundled plugin: posts. Posts with categories and tags: the site's index, its posts page and its feed (`index`, ADR 0046). Their address follows the setting `plugin.@coreleaf/plugin-posts.permalink`, default `/:slug`, chosen under **Settings → Links** (ADR 0047). It can be turned off, from the admin or with `plugins: { disabled: ["@coreleaf/plugin-posts"] }` in `cms.config.ts`: its content is kept, not served.

Its content types are declared in `plugin.json` and its module runs no code: the core does the rest, as for any plugin's content types (ADR 0044). They are the definitions the core gave posts before phase 4, so a site upgraded from an earlier version keeps its entries and URLs.

`released-definitions.json` holds the definitions of its last release: a test refuses a change from them that removes or rewrites data. Update it when a version is released.
