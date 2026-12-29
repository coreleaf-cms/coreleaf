import { registerMessages } from "@coreleaf/admin-ui";
import type { SiteNotice } from "@coreleaf/sdk";
import type { ThemeNotice } from "./notice-text.ts";

/**
 * The texts of the site notices that only System shows. A namespace of
 * their own, loaded with System, so the initial chunk keeps its budget: the
 * dashboard shows only the two of the theme, which stay in the core texts.
 */
export const noticeMessages = registerMessages("notices", {
  en: {
    "system.notice.plugin_update_failed":
      "A plugin's update failed: its previous version runs again, with its data as before.",
    "system.notice.restart_recommended":
      "A plugin or a theme changed version without a restart. Restart the server when convenient: its previous version stays in memory until then.",
    "system.themeRollback": "Return to {version}",
    "system.notice.term_route_taken": "A term has no page: its path is taken.",
    "system.notice.taxonomy_reserved_slug": "A taxonomy is under a reserved prefix.",
    "system.notice.reading_not_applied": "A Reading setting of cms.config.ts is not applied.",
    "system.notice.theme_refused": "A theme cannot be used.",
    "system.notice.theme_query_failed": "A query of the theme failed while it was checked.",
    "system.notice.theme_query_reference":
      "A query of the theme reads something the site does not have, or cannot run as written: it shows nothing.",
    "system.notice.plugin_failed": "A plugin failed to load and was left deactivated.",
    "system.notice.plugin_blocks_hidden": {
      one: "{count} entry uses blocks of a deactivated plugin: they are not shown until it is activated.",
      other:
        "{count} entries use blocks of a deactivated plugin: they are not shown until it is activated.",
    },
    "system.notice.package_upload_ignored":
      "cms.config.ts declares a theme or plugin that was also uploaded: the uploaded versions are ignored, and their data is kept.",
    "system.notice.plugin_head_overlap":
      "Two active plugins write the same tags in the head of your pages: the one activated last wins them. Deactivate one if that is not what you want.",
    "system.notice.front_page_missing": "Your site has no front page: choose one in Reading.",
    "system.notice.bundled_permissions_granted":
      "A plugin that comes with the CMS was given new permissions with this update. Deactivate it in Plugins if your site should not allow them.",
    "system.notice.mail_unconfigured":
      "A plugin tried to send an email, but your site has no mail server: set mail in cms.config.ts.",
    "system.notice.mail_limit_reached":
      "A plugin sent its emails for the hour: the next ones were not sent. The limit is mail.maxPerHour in cms.config.ts.",
    "system.notice.secret_lost":
      "A secret was left out when the site was restored without its encryption key: write it again.",
    "system.notice.secret_regenerated":
      "A new secret was made after the site was restored without its encryption key. Copy it into the services that used the old one.",
    "system.notice.backup_failed":
      "The last scheduled backup failed; it is tried again soon. See Settings › Backups.",
    "system.notice.backups_unavailable":
      "cms.config.ts sets backups, but the database is Postgres: no backup is made. Back it up with pg_dump.",
    "system.secretSettings": "Open the plugin's settings",
    "system.secretDismiss": "Done, dismiss",
    "reading.frontPageMissing":
      "Your site has no front page: its address shows a page that does not exist. Choose a page below.",
  },
  es: {
    "system.notice.plugin_update_failed":
      "La actualización de un plugin falló: vuelve a funcionar su versión anterior, con sus datos como estaban.",
    "system.notice.restart_recommended":
      "Un plugin o un tema cambió de versión sin reiniciar. Reinicia el servidor cuando te venga bien: hasta entonces su versión anterior sigue en memoria.",
    "system.themeRollback": "Volver a {version}",
    "system.notice.term_route_taken": "Un término no tiene página: su ruta está ocupada.",
    "system.notice.taxonomy_reserved_slug": "Una taxonomía está bajo un prefijo reservado.",
    "system.notice.reading_not_applied": "Un ajuste de Lectura de cms.config.ts no se aplica.",
    "system.notice.theme_refused": "Un tema no se puede usar.",
    "system.notice.theme_query_failed": "Una consulta del tema falló al comprobarla.",
    "system.notice.theme_query_reference":
      "Una consulta del tema lee algo que el sitio no tiene, o no puede hacerse tal como está escrita: no muestra nada.",
    "system.notice.plugin_failed": "Un plugin no se pudo cargar y quedó desactivado.",
    "system.notice.plugin_blocks_hidden": {
      one: "{count} entrada usa bloques de un plugin desactivado: no se muestran hasta que se active.",
      other:
        "{count} entradas usan bloques de un plugin desactivado: no se muestran hasta que se active.",
    },
    "system.notice.package_upload_ignored":
      "cms.config.ts declara un tema o plugin que también se subió: las versiones subidas se ignoran y sus datos se conservan.",
    "system.notice.plugin_head_overlap":
      "Dos plugins activos escriben las mismas etiquetas en el encabezado de tus páginas: se las queda el activado el último. Desactiva uno si no es lo que quieres.",
    "system.notice.front_page_missing": "Tu sitio no tiene portada: elige una en Lectura.",
    "system.notice.bundled_permissions_granted":
      "Un plugin que viene con el CMS recibió permisos nuevos con esta actualización. Desactívalo en Plugins si tu sitio no debe permitirlos.",
    "system.notice.mail_unconfigured":
      "Un plugin intentó enviar un correo, pero tu sitio no tiene servidor de correo: configura mail en cms.config.ts.",
    "system.notice.mail_limit_reached":
      "Un plugin envió sus correos de la hora: los siguientes no se enviaron. El límite es mail.maxPerHour en cms.config.ts.",
    "system.notice.secret_lost":
      "Un secreto quedó fuera al restaurar el sitio sin su clave de cifrado: vuelve a escribirlo.",
    "system.notice.secret_regenerated":
      "Se generó un secreto nuevo tras restaurar el sitio sin su clave de cifrado. Cópialo en los servicios que usaban el anterior.",
    "system.notice.backup_failed":
      "La última copia programada falló; se reintenta pronto. Mira Ajustes › Copias de seguridad.",
    "system.notice.backups_unavailable":
      "cms.config.ts define backups, pero la base de datos es Postgres: no se hace ninguna copia. Usa pg_dump.",
    "system.secretSettings": "Abrir los ajustes del plugin",
    "system.secretDismiss": "Hecho, descartar",
    "reading.frontPageMissing":
      "Tu sitio no tiene portada: su dirección muestra una página que no existe. Elige una página aquí debajo.",
  },
});

/** The translated text of a site notice; its English `message` is the detail. */
export const NOTICE_TEXT = {
  term_route_taken: "system.notice.term_route_taken",
  taxonomy_reserved_slug: "system.notice.taxonomy_reserved_slug",
  reading_not_applied: "system.notice.reading_not_applied",
  theme_refused: "system.notice.theme_refused",
  theme_query_failed: "system.notice.theme_query_failed",
  theme_query_reference: "system.notice.theme_query_reference",
  plugin_failed: "system.notice.plugin_failed",
  plugin_blocks_hidden: "system.notice.plugin_blocks_hidden",
  package_upload_ignored: "system.notice.package_upload_ignored",
  plugin_update_failed: "system.notice.plugin_update_failed",
  restart_recommended: "system.notice.restart_recommended",
  plugin_head_overlap: "system.notice.plugin_head_overlap",
  front_page_missing: "system.notice.front_page_missing",
  bundled_permissions_granted: "system.notice.bundled_permissions_granted",
  mail_unconfigured: "system.notice.mail_unconfigured",
  mail_limit_reached: "system.notice.mail_limit_reached",
  secret_lost: "system.notice.secret_lost",
  secret_regenerated: "system.notice.secret_regenerated",
  backup_failed: "system.notice.backup_failed",
  backups_unavailable: "system.notice.backups_unavailable",
} as const satisfies Record<Exclude<SiteNotice["code"], ThemeNotice>, string>;
