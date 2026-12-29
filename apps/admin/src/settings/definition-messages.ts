import { registerMessages } from "@coreleaf/admin-ui";

/**
 * Texts of a plugin's content types in Structure (ADR 0044). A namespace of
 * their own, loaded with that screen, so the initial chunk keeps its budget.
 */
export const definitionMessages = registerMessages("definitions", {
  en: {
    "structure.sourcePlugin": "Plugin {plugin}",
    "structure.pluginNotice":
      "This content type belongs to the plugin {plugin}: it changes when the plugin is updated, not here.",
    "menus.hiddenPluginInactive": "its plugin is deactivated",
    "entries.pluginInactive":
      "The plugin {plugin} is deactivated: this content is not published on the site.",
    "plugins.contentKept": {
      one: "Its content is kept: {count} entry in {collection}.",
      other: "Its content is kept: {count} entries in {collection}.",
    },
  },
  es: {
    "structure.sourcePlugin": "Plugin {plugin}",
    "structure.pluginNotice":
      "Este tipo de contenido es del plugin {plugin}: cambia al actualizar el plugin, no aquí.",
    "menus.hiddenPluginInactive": "su plugin está desactivado",
    "entries.pluginInactive":
      "El plugin {plugin} está desactivado: este contenido no se publica en el sitio.",
    "plugins.contentKept": {
      one: "Se conserva su contenido: {count} entrada en {collection}.",
      other: "Se conserva su contenido: {count} entradas en {collection}.",
    },
  },
});
