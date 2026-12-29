import { registerMessages } from "@coreleaf/admin-ui";

/**
 * Texts of the Plugins screen and of the plugin sections of System (phase 4
 * step 1e). A namespace of their own, loaded with those screens, so the
 * initial chunk keeps its budget.
 */
export const pluginMessages = registerMessages("plugins", {
  en: {
    "plugins.restoreData": "Restore its data",
    "plugins.copyUnavailable":
      "The copy of its deleted data is not on this server: a restored backup does not bring such copies back.",
    "plugins.restoreTitle": "Restore the data of {name}?",
    "plugins.restoreHelp":
      "Its data was deleted when it was uninstalled. A copy of {version} from {date} is kept, and it brings back:",
    "plugins.restoreNotCopied":
      "Only its tables were copied: its settings, queued jobs and redirect rules do not come back.",
    "plugins.restoreLater": "Not now",
    "plugins.confirmRestore": "Restore",
    "plugins.rollback": "Roll back to {version}",
    "plugins.rollbackTitle": "Roll back {name} to {version}?",
    "plugins.rollbackHelp":
      "No restart is needed. The site's content is not touched: only the plugin's own data.",
    "plugins.rollbackKeeps": "Its data stays as it is: the update did not change its tables.",
    "plugins.rollbackLoses": {
      one: "{count} record created since the update will be lost.",
      other: "{count} records created since the update will be lost.",
    },
    "plugins.rollbackRestores":
      "Its data goes back to the copy taken before the update. Nothing was created since.",
    "plugins.confirmRollback": "Roll back",
    "plugins.deleteVersions": "Delete previous versions",
    "plugins.deleteVersionsTitle": "Delete the previous versions of {name}?",
    "plugins.deleteVersionsList":
      "These versions and the copies of their data are deleted: {versions}.",
    "plugins.deleteVersionsNone":
      "No previous version can be deleted now: they are in use until the server restarts.",
    "plugins.deleteVersionsRollback": "After this, the last update can no longer be rolled back.",
    "plugins.confirmDeleteVersions": "Delete",
    "plugins.update": "Update to {version}",
    "plugins.updateTitle": "Update {name} to {version}?",
    "plugins.updateHelp":
      "No restart is needed: the current version stops, its tables change (copied first when they do), and the new one starts. If the new version fails, the current one runs again with its data as before.",
    "plugins.updateInactive":
      "It is deactivated: it will use the new version, and its tables change when you activate it.",
    "plugins.updatePermissions": "Updating approves these new permissions:",
    "plugins.updateSteps": "Its tables change:",
    "plugins.confirmUpdate": "Update",
    "plugins.uploadLabel": "Upload a plugin",
    "plugins.uploadHelp":
      "A .zip of the plugin's package, up to 50 MB. It is checked and kept; none of its code runs until you activate it.",
    "plugins.uploadButton": "Upload",
    "plugins.uploaded": "Uploaded",
    "plugins.uploadedTitle": "{name} {version} was uploaded",
    "plugins.alreadyUploaded":
      "This version was already uploaded with the same files: nothing changed.",
    "plugins.uploadedHelp":
      "Nothing of it has run. Install it to add it to the site; activating it later runs its code with these permissions.",
    "plugins.uploadedInstalled":
      "The site has this plugin installed in another version: it keeps that one until you update it.",
    "plugins.notNow": "Not now",
    "plugins.title": "Plugins",
    "plugins.page.loading": "Loading…",
    "plugins.slot.failed":
      "The panel of {plugin} failed to load. Its error is in the browser's console.",
    "plugins.page.missing": "This plugin page does not exist, or your account cannot open it.",
    "plugins.page.failed":
      "The page of {plugin} failed to load. Its error is in the browser's console.",
    "plugins.none": "There are no plugins. Add one to plugins.packages in cms.config.ts.",
    "plugins.status.available": "Not installed",
    "plugins.status.inactive": "Inactive",
    "plugins.status.active": "Active",
    "plugins.status.uninstalled": "Uninstalled",
    "plugins.bundled": "Bundled",
    "plugins.notRunning": "Not loaded in this process",
    "plugins.lockedRequired": "The site needs it: it cannot be deactivated or uninstalled.",
    "plugins.lockedConfig": "Turned off in cms.config.ts: turn it on there.",
    "plugins.install": "Install",
    "plugins.approve": "Approve permissions",
    "plugins.activate": "Activate",
    "plugins.deactivate": "Deactivate",
    "plugins.uninstall": "Uninstall",
    "plugins.permissions": "Permissions",
    "plugins.permissionsDetails": "View details",
    "plugins.category.content": "Content",
    "plugins.category.media": "Media",
    "plugins.category.data": "Data",
    "plugins.category.api": "API",
    "plugins.category.network": "Network",
    "plugins.category.email": "Email",
    "plugins.category.jobs": "Jobs",
    "plugins.category.site": "Public site",
    "plugins.category.admin": "Admin",
    "plugins.uploadOpen": "Upload plugin",
    "plugins.actionsFor": "More actions for {name}",
    "plugins.filter": "Show",
    "plugins.filter.all": "All",
    "plugins.filter.active": "Active",
    "plugins.filter.inactive": "Inactive",
    "plugins.filterNone": "No plugin here.",
    "plugins.notApproved": "Not approved",
    "plugins.tables": "Tables: {tables}",
    "plugins.capabilities": "Its capabilities, for administrators only: {capabilities}",
    "plugins.problem": "It cannot be used: {reason}",
    "plugins.failure": "It was left deactivated:",
    "plugins.confirmTablesTitle": "Activate {name}?",
    "plugins.confirmTables": "This version removes data from its tables. A copy is kept first.",
    "plugins.confirmActivate": "Activate and remove the data",
    "plugins.overlapTitle": "Activate {name}?",
    "plugins.overlapIntro":
      "Another active plugin already writes some of the same tags in the head of your pages, which search engines and link previews read.",
    "plugins.overlapKeys": "{name} and {other} both write {keys}.",
    "plugins.overlapKeep":
      "If you keep both, {name} wins those tags, because it is activated last.",
    "plugins.overlapKeepButton": "Keep both",
    "plugins.overlapReplace": "Deactivate {others} and activate",
    "plugins.cancel": "Cancel",
    "plugins.deactivateTitle": "Deactivate {name}?",
    "plugins.blockUses": {
      one: "Its blocks are used in {count} entry; they will not show while it is deactivated. The content stays, and shows again when you activate it.",
      other:
        "Its blocks are used in {count} entries; they will not show while it is deactivated. The content stays, and shows again when you activate it.",
    },
    "plugins.confirmDeactivate": "Deactivate",
    "plugins.deactivateIntro":
      "While it is deactivated, what it shows is not published on the site. Its content stays, and is published again when you activate it.",
    "plugins.routesLost": {
      one: "{label}: {count} address stops working.",
      other: "{label}: {count} addresses stop working.",
    },
    "plugins.frontPageEmptied":
      "Your site's front page shows content of {name}: without it, the front page would be empty. Choose a page to show instead.",
    "plugins.frontPageChoice": "Front page",
    "plugins.frontPageType": "Content type",
    "plugins.useFrontPage": "Use this page and deactivate",
    "plugins.deactivateAnyway": "Deactivate anyway",
    "plugins.frontPageSavedOnly":
      "The front page was saved, but {name} could not be deactivated: {error}",
    "plugins.uninstallTitle": "Uninstall {name}?",
    "plugins.uninstallChoose": "Its code stops running. Choose what happens to its data.",
    "plugins.uninstallData": "Its data",
    "plugins.keepData": "Keep its data (installing it again finds it)",
    "plugins.deleteData": "Delete its data",
    "plugins.confirmDelete": "Uninstall and delete the data",
    "plugins.permission.content:read": "Read content",
    "plugins.permission.content:write": "Create, edit and trash content",
    "plugins.permission.content:define": "Create its own content types",
    "plugins.permission.media:read": "Read the media library",
    "plugins.permission.media:write": "Change alt text and delete media",
    "plugins.permission.tables": "Keep data in its own tables",
    "plugins.permission.settings": "Keep its own settings and secrets",
    "plugins.permission.api:routes": "Add API routes",
    "plugins.permission.forms:public": "Receive public form submissions",
    "plugins.permission.webhooks:incoming": "Receive webhooks from other services",
    "plugins.permission.http:fetch": "Make requests to other servers",
    "plugins.permission.http:fetch.setting": "Send data to the address you set in its settings",
    "plugins.permission.jobs": "Run scheduled jobs",
    "plugins.permission.mail:send": "Send email from your site's address to any address",
    "plugins.permission.render:head": "Add tags to the head of public pages",
    "plugins.permission.render:csp":
      "Let visitors' browsers load images or data from the addresses you set in its settings",
    "plugins.permission.redirects": "Redirect paths of the public site",
    "plugins.permission.admin:ui":
      "Adds screens and panels to the admin, which run with your session",
    "plugins.permission.cache:visitor": "Vary cached pages by visitor",
    "system.pluginCopies": "Copies of plugin data",
    "system.noPluginCopies": "There are no copies.",
    "system.pluginCopy.migrate": "{plugin} {version}, before its tables changed, {date}",
    "system.pluginCopy.restore": "{plugin} {version}, before a restore, {date}",
    "system.pluginCopy.drop": "{plugin} {version}, before its data was deleted, {date}",
    "system.deletePluginCopy": "Delete",
    "plugins.subtitle":
      "Extend the site. Activating a plugin runs its code; its permissions say what it may reach through the CMS.",
    "plugins.trust":
      "Install only plugins from sources you trust. A plugin's code runs inside the server with full access to it: its permissions protect the CMS's services, not the system. Its admin code runs in your browser with your administrator's session.",
    "plugins.safeMode":
      "Safe mode (CMS_SAFE_MODE): only the bundled plugins are loaded. The others keep their status and load again after a restart without it.",
    "plugins.dropTable": {
      one: "Delete the table {field} ({count} row)",
      other: "Delete the table {field} ({count} rows)",
    },
    "plugins.dropColumn": {
      one: "Delete the column {field} ({count} row with a value)",
      other: "Delete the column {field} ({count} rows with a value)",
    },
    "plugins.deleteDataConfirm":
      "This will be deleted. A copy of the tables is kept first, and you can delete it in System.",
    "plugins.tableRows": { one: "{table}: {count} row", other: "{table}: {count} rows" },
    "plugins.settingRows": {
      one: "{count} stored setting or secret",
      other: "{count} stored settings and secrets",
    },
    "plugins.settings": "Settings",
    "plugins.settingsTitle": "Settings of {name}",
    "plugins.settingsHelp":
      "Kept with the site's settings and exported with them. Secrets are never shown or exported.",
    "plugins.settingsLocked": "Set in cms.config.ts: change it there.",
    "plugins.settingsMoves": {
      one: "1 published entry changes address. Its old address will redirect to the new one.",
      other:
        "{count} published entries change address. Their old addresses will redirect to the new ones.",
    },
    "plugins.settingsConfirm": "Save and change the addresses",
    "plugins.secrets": "Secrets",
    "plugins.save": "Save",
    "plugins.loading": "Loading…",
    "plugins.jobRows": { one: "{count} queued job", other: "{count} queued jobs" },
    "plugins.redirectRows": { one: "{count} redirect rule", other: "{count} redirect rules" },
    "system.jobs": "Plugins' scheduled jobs",
    "system.jobsHelp":
      "Jobs run in the background, at least once. A job that fails is tried again later; after its last attempt it is dead until you retry it.",
    "system.noJobs": "There are no jobs.",
    "system.job.pending": "{plugin}: {name}, waiting, runs {date}",
    "system.jobMail": "an email",
    "system.job.running": "{plugin}: {name}, running",
    "system.job.dead": {
      one: "{plugin}: {name}, dead after {count} attempt",
      other: "{plugin}: {name}, dead after {count} attempts",
    },
    "system.jobRecurring": "recurring",
    "system.jobAttempts": "Attempt {attempts} of {max} failed",
    "system.jobRetry": "Retry",
    "system.jobRetried": "Queued again: it runs shortly.",
    "system.pluginCopiesHelp":
      "Taken before a plugin's tables change or are deleted. The two newest of each plugin are kept.",
  },
  es: {
    "plugins.restoreData": "Restaurar sus datos",
    "plugins.copyUnavailable":
      "La copia de sus datos borrados no está en este servidor: una copia de seguridad restaurada no trae esas copias.",
    "plugins.restoreTitle": "¿Restaurar los datos de {name}?",
    "plugins.restoreHelp":
      "Sus datos se borraron al desinstalarlo. Se conserva una copia de {version} del {date}, que recupera:",
    "plugins.restoreNotCopied":
      "Solo se copiaron sus tablas: sus ajustes, sus tareas en cola y sus redirecciones no vuelven.",
    "plugins.restoreLater": "Ahora no",
    "plugins.confirmRestore": "Restaurar",
    "plugins.rollback": "Volver a {version}",
    "plugins.rollbackTitle": "¿Volver {name} a {version}?",
    "plugins.rollbackHelp":
      "No hace falta reiniciar. El contenido del sitio no se toca: solo los datos propios del plugin.",
    "plugins.rollbackKeeps":
      "Sus datos se quedan como están: la actualización no cambió sus tablas.",
    "plugins.rollbackLoses": {
      one: "Se perderá {count} registro creado desde la actualización.",
      other: "Se perderán {count} registros creados desde la actualización.",
    },
    "plugins.rollbackRestores":
      "Sus datos vuelven a la copia hecha antes de la actualización. No se creó nada desde entonces.",
    "plugins.confirmRollback": "Volver",
    "plugins.deleteVersions": "Borrar versiones anteriores",
    "plugins.deleteVersionsTitle": "¿Borrar las versiones anteriores de {name}?",
    "plugins.deleteVersionsList":
      "Se borran estas versiones y las copias de sus datos: {versions}.",
    "plugins.deleteVersionsNone":
      "Ahora no se puede borrar ninguna versión anterior: están en uso hasta que se reinicie el servidor.",
    "plugins.deleteVersionsRollback": "Después ya no se podrá deshacer la última actualización.",
    "plugins.confirmDeleteVersions": "Borrar",
    "plugins.update": "Actualizar a {version}",
    "plugins.updateTitle": "¿Actualizar {name} a {version}?",
    "plugins.updateHelp":
      "No hace falta reiniciar: la versión actual se detiene, sus tablas cambian (antes se copian si cambian) y arranca la nueva. Si la nueva versión falla, vuelve a funcionar la actual con sus datos como estaban.",
    "plugins.updateInactive":
      "Está desactivado: usará la nueva versión, y sus tablas cambian cuando lo actives.",
    "plugins.updatePermissions": "Al actualizar apruebas estos permisos nuevos:",
    "plugins.updateSteps": "Sus tablas cambian:",
    "plugins.confirmUpdate": "Actualizar",
    "plugins.uploadLabel": "Subir un plugin",
    "plugins.uploadHelp":
      "Un .zip con el paquete del plugin, de hasta 50 MB. Se comprueba y se guarda; nada de su código se ejecuta hasta que lo actives.",
    "plugins.uploadButton": "Subir",
    "plugins.uploaded": "Subido",
    "plugins.uploadedTitle": "Se subió {name} {version}",
    "plugins.alreadyUploaded":
      "Esta versión ya se había subido con los mismos archivos: no cambió nada.",
    "plugins.uploadedHelp":
      "No se ha ejecutado nada de él. Instálalo para añadirlo al sitio; al activarlo después, su código se ejecuta con estos permisos.",
    "plugins.uploadedInstalled":
      "El sitio tiene este plugin instalado en otra versión: la conserva hasta que lo actualices.",
    "plugins.notNow": "Ahora no",
    "plugins.title": "Plugins",
    "plugins.page.loading": "Cargando…",
    "plugins.slot.failed":
      "El panel de {plugin} no se pudo cargar. Su error está en la consola del navegador.",
    "plugins.page.missing": "Esta página de plugin no existe, o tu cuenta no puede abrirla.",
    "plugins.page.failed":
      "La página de {plugin} no se pudo cargar. Su error está en la consola del navegador.",
    "plugins.none": "No hay plugins. Añade uno a plugins.packages en cms.config.ts.",
    "plugins.status.available": "Sin instalar",
    "plugins.status.inactive": "Inactivo",
    "plugins.status.active": "Activo",
    "plugins.status.uninstalled": "Desinstalado",
    "plugins.bundled": "Incluido",
    "plugins.notRunning": "No está cargado en este proceso",
    "plugins.lockedRequired": "El sitio lo necesita: no se puede desactivar ni desinstalar.",
    "plugins.lockedConfig": "Desactivado en cms.config.ts: actívalo allí.",
    "plugins.install": "Instalar",
    "plugins.approve": "Aprobar permisos",
    "plugins.activate": "Activar",
    "plugins.deactivate": "Desactivar",
    "plugins.uninstall": "Desinstalar",
    "plugins.permissions": "Permisos",
    "plugins.permissionsDetails": "Ver detalles",
    "plugins.category.content": "Contenido",
    "plugins.category.media": "Medios",
    "plugins.category.data": "Datos",
    "plugins.category.api": "API",
    "plugins.category.network": "Red",
    "plugins.category.email": "Correo",
    "plugins.category.jobs": "Tareas",
    "plugins.category.site": "Sitio público",
    "plugins.category.admin": "Admin",
    "plugins.uploadOpen": "Subir plugin",
    "plugins.actionsFor": "Más acciones de {name}",
    "plugins.filter": "Mostrar",
    "plugins.filter.all": "Todos",
    "plugins.filter.active": "Activos",
    "plugins.filter.inactive": "Inactivos",
    "plugins.filterNone": "No hay plugins aquí.",
    "plugins.notApproved": "Sin aprobar",
    "plugins.tables": "Tablas: {tables}",
    "plugins.capabilities": "Sus capacidades, solo para administradores: {capabilities}",
    "plugins.problem": "No se puede usar: {reason}",
    "plugins.failure": "Quedó desactivado:",
    "plugins.confirmTablesTitle": "¿Activar {name}?",
    "plugins.confirmTables": "Esta versión borra datos de sus tablas. Antes se guarda una copia.",
    "plugins.confirmActivate": "Activar y borrar los datos",
    "plugins.overlapTitle": "¿Activar {name}?",
    "plugins.overlapIntro":
      "Otro plugin activo ya escribe algunas de las mismas etiquetas en el encabezado de tus páginas, que leen los buscadores y las vistas previas de enlaces.",
    "plugins.overlapKeys": "{name} y {other} escriben {keys}.",
    "plugins.overlapKeep":
      "Si mantienes los dos, {name} se queda con esas etiquetas, porque se activa el último.",
    "plugins.overlapKeepButton": "Mantener los dos",
    "plugins.overlapReplace": "Desactivar {others} y activar",
    "plugins.cancel": "Cancelar",
    "plugins.deactivateTitle": "¿Desactivar {name}?",
    "plugins.blockUses": {
      one: "Sus bloques se usan en {count} entrada; no se mostrarán mientras esté desactivado. El contenido se conserva y vuelve a mostrarse al activarlo.",
      other:
        "Sus bloques se usan en {count} entradas; no se mostrarán mientras esté desactivado. El contenido se conserva y vuelve a mostrarse al activarlo.",
    },
    "plugins.confirmDeactivate": "Desactivar",
    "plugins.deactivateIntro":
      "Mientras esté desactivado, lo que muestra no se publica en el sitio. Su contenido se conserva, y vuelve a publicarse cuando lo actives.",
    "plugins.routesLost": {
      one: "{label}: {count} dirección deja de funcionar.",
      other: "{label}: {count} direcciones dejan de funcionar.",
    },
    "plugins.frontPageEmptied":
      "La portada de tu sitio muestra contenido de {name}: sin él, la portada quedaría vacía. Elige una página para mostrar en su lugar.",
    "plugins.frontPageChoice": "Portada",
    "plugins.frontPageType": "Tipo de contenido",
    "plugins.useFrontPage": "Usar esta página y desactivar",
    "plugins.deactivateAnyway": "Desactivar de todos modos",
    "plugins.frontPageSavedOnly":
      "La portada se guardó, pero {name} no se pudo desactivar: {error}",
    "plugins.uninstallTitle": "¿Desinstalar {name}?",
    "plugins.uninstallChoose": "Su código deja de ejecutarse. Elige qué pasa con sus datos.",
    "plugins.uninstallData": "Sus datos",
    "plugins.keepData": "Conservar sus datos (al instalarlo de nuevo los encuentra)",
    "plugins.deleteData": "Borrar sus datos",
    "plugins.confirmDelete": "Desinstalar y borrar los datos",
    "plugins.permission.content:read": "Leer contenido",
    "plugins.permission.content:write": "Crear, editar y enviar contenido a la papelera",
    "plugins.permission.content:define": "Crea tipos de contenido propios",
    "plugins.permission.media:read": "Leer la biblioteca de medios",
    "plugins.permission.media:write": "Cambiar el texto alternativo y borrar medios",
    "plugins.permission.tables": "Guardar datos en sus propias tablas",
    "plugins.permission.settings": "Guardar sus propios ajustes y secretos",
    "plugins.permission.api:routes": "Añadir rutas a la API",
    "plugins.permission.forms:public": "Recibir envíos de formularios públicos",
    "plugins.permission.webhooks:incoming": "Recibir webhooks de otros servicios",
    "plugins.permission.http:fetch": "Hacer peticiones a otros servidores",
    "plugins.permission.http:fetch.setting":
      "Enviar datos a la dirección que pongas en sus ajustes",
    "plugins.permission.jobs": "Ejecutar trabajos programados",
    "plugins.permission.mail:send":
      "Enviar correos desde la dirección de tu sitio a cualquier dirección",
    "plugins.permission.render:head": "Añadir etiquetas al head de las páginas públicas",
    "plugins.permission.render:csp":
      "Permitir que el navegador del visitante cargue imágenes o datos de las direcciones que pongas en sus ajustes",
    "plugins.permission.redirects": "Redirigir rutas del sitio público",
    "plugins.permission.admin:ui":
      "Añade pantallas y paneles al admin, que se ejecutan con tu sesión",
    "plugins.permission.cache:visitor": "Variar las páginas en caché según el visitante",
    "system.pluginCopies": "Copias de datos de plugins",
    "system.noPluginCopies": "No hay copias.",
    "system.pluginCopy.migrate": "{plugin} {version}, antes de cambiar sus tablas, {date}",
    "system.pluginCopy.restore": "{plugin} {version}, antes de una restauración, {date}",
    "system.pluginCopy.drop": "{plugin} {version}, antes de borrar sus datos, {date}",
    "system.deletePluginCopy": "Borrar",
    "plugins.subtitle":
      "Amplía el sitio. Activar un plugin ejecuta su código; sus permisos dicen a qué puede llegar a través del CMS.",
    "plugins.trust":
      "Instala solo plugins de fuentes en las que confíes. El código de un plugin corre dentro del servidor con acceso total a él: sus permisos protegen los servicios del CMS, no el sistema. Su código de admin se ejecuta en tu navegador con tu sesión de administrador.",
    "plugins.safeMode":
      "Modo seguro (CMS_SAFE_MODE): solo se cargan los plugins incluidos. Los demás conservan su estado y vuelven a cargarse al reiniciar sin él.",
    "plugins.dropTable": {
      one: "Borrar la tabla {field} ({count} fila)",
      other: "Borrar la tabla {field} ({count} filas)",
    },
    "plugins.dropColumn": {
      one: "Borrar la columna {field} ({count} fila con valor)",
      other: "Borrar la columna {field} ({count} filas con valor)",
    },
    "plugins.deleteDataConfirm":
      "Se borrará lo siguiente. Antes se guarda una copia de las tablas, que puedes borrar en System.",
    "plugins.tableRows": { one: "{table}: {count} fila", other: "{table}: {count} filas" },
    "plugins.settingRows": {
      one: "{count} ajuste o secreto guardado",
      other: "{count} ajustes y secretos guardados",
    },
    "plugins.settings": "Ajustes",
    "plugins.settingsTitle": "Ajustes de {name}",
    "plugins.settingsHelp":
      "Se guardan con los ajustes del sitio y se exportan con ellos. Los secretos nunca se muestran ni se exportan.",
    "plugins.settingsLocked": "Fijado en cms.config.ts: cámbialo allí.",
    "plugins.settingsMoves": {
      one: "1 entrada publicada cambia de dirección. Su dirección anterior redirigirá a la nueva.",
      other:
        "{count} entradas publicadas cambian de dirección. Sus direcciones anteriores redirigirán a las nuevas.",
    },
    "plugins.settingsConfirm": "Guardar y cambiar las direcciones",
    "plugins.secrets": "Secretos",
    "plugins.save": "Guardar",
    "plugins.loading": "Cargando…",
    "plugins.jobRows": { one: "{count} trabajo en cola", other: "{count} trabajos en cola" },
    "plugins.redirectRows": {
      one: "{count} regla de redirección",
      other: "{count} reglas de redirección",
    },
    "system.jobs": "Trabajos programados de plugins",
    "system.jobsHelp":
      "Los trabajos se ejecutan en segundo plano, al menos una vez. Si uno falla, se vuelve a intentar más tarde; tras su último intento queda muerto hasta que lo reintentes.",
    "system.noJobs": "No hay trabajos.",
    "system.job.pending": "{plugin}: {name}, en espera, se ejecuta {date}",
    "system.jobMail": "un correo",
    "system.job.running": "{plugin}: {name}, en ejecución",
    "system.job.dead": {
      one: "{plugin}: {name}, muerto tras {count} intento",
      other: "{plugin}: {name}, muerto tras {count} intentos",
    },
    "system.jobRecurring": "periódica",
    "system.jobAttempts": "Falló el intento {attempts} de {max}",
    "system.jobRetry": "Reintentar",
    "system.jobRetried": "En cola otra vez: se ejecutará en breve.",
    "system.pluginCopiesHelp":
      "Se toman antes de cambiar o borrar las tablas de un plugin. Se conservan las dos más recientes de cada plugin.",
  },
});
