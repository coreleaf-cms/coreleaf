import { definePlugin } from "@coreleaf/plugin-kit";

/**
 * The bundled `posts` plugin (ADR 0045): posts with categories and tags, the
 * site's index (the posts page and the feed). Its content types are declared
 * in `plugin.json`, its permalink is one of its settings (ADR 0047), and the
 * core does the rest, as for any plugin's content types.
 */
export default definePlugin({});
