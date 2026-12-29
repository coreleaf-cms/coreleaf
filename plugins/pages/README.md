# @coreleaf/plugin-pages

Bundled plugin: pages. Pages in a tree, whose entries can be the site's front page (`frontPage`) and render with the `page` templates (ADR 0046). The site needs them: this plugin cannot be deactivated nor uninstalled (ADR 0045).

Its content types are declared in `plugin.json` and its module runs no code: the core does the rest, as for any plugin's content types (ADR 0044). They are the definitions the core gave pages before phase 4, so a site upgraded from an earlier version keeps its entries and URLs.

`released-definitions.json` holds the definitions of its last release: a test refuses a change from them that removes or rewrites data. Update it when a version is released.
