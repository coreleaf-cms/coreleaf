import { definePlugin } from "@coreleaf/plugin-kit";

/**
 * The bundled `pages` plugin (ADR 0045): pages in a tree, whose entries can
 * be the front page and render with the `page` templates. Its content type
 * is declared in `plugin.json`; the core does the rest, as for any plugin's
 * content type. It cannot be deactivated: the site needs its pages.
 */
export default definePlugin({});
