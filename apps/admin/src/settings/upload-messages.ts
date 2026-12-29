import { registerMessages } from "@coreleaf/admin-ui";

/**
 * Texts of uploading a theme in Appearance, and of its versions (ADR 0044). A namespace of their
 * own, loaded with that screen, so the initial chunk keeps its budget.
 */
export const uploadMessages = registerMessages("uploads", {
  en: {
    "appearance.uploadLabel": "Upload a theme",
    "appearance.uploadHelp":
      "A .zip of the theme's package, up to 50 MB. It is checked and kept; none of its code runs until you activate it.",
    "appearance.uploadButton": "Upload",
    "appearance.uploadTrust":
      "Install only themes from sources you trust: a theme's code runs inside the server, with full access to it.",
    "appearance.uploaded":
      "{name} {version} was uploaded. Nothing of it has run: activate it below to use it.",
    "appearance.alreadyUploaded":
      "{name} {version} was already uploaded with the same files: nothing changed.",
    "appearance.uploadedBadge": "Uploaded",
    "appearance.needsInstall":
      "Needs permission to install code: this runs uploaded code that has not run on this site.",
    "appearance.update": "Update to {version}",
    "appearance.rollback": "Roll back to {version}",
    "appearance.deleteVersions": "Delete previous versions",
    "appearance.versionTitle": "Use {name} {version}?",
    "appearance.versionHelp":
      "No restart is needed. If this version does not load, the current one stays in use.",
    "appearance.versionHelpInactive":
      "The theme is not active: only the version it will use changes, and none of its code runs now.",
    "appearance.versionNoChanges": "Nothing else changes for the site's content.",
    "appearance.versionTemplate": {
      one: "{count} entry of {collection} will use the default template instead of “{template}”",
      other:
        "{count} entries of {collection} will use the default template instead of “{template}”",
    },
    "appearance.versionLocations": "Menu locations of this version that no menu fills:",
    "appearance.versionTokens": "Token overrides not used with this version (they are kept):",
    "appearance.confirmVersion": "Use {version}",
    "appearance.deleteVersionsTitle": "Delete the previous versions of {name}?",
    "appearance.deleteVersionsList": "These versions are deleted: {versions}.",
    "appearance.deleteVersionsNone":
      "No previous version can be deleted now: they are in use until the server restarts.",
    "appearance.deleteVersionsRollback": "After this, there is no version to roll back to.",
    "appearance.confirmDeleteVersions": "Delete",
    "appearance.cancelVersion": "Cancel",
  },
  es: {
    "appearance.uploadLabel": "Subir un tema",
    "appearance.uploadHelp":
      "Un .zip con el paquete del tema, de hasta 50 MB. Se comprueba y se guarda; nada de su código se ejecuta hasta que lo actives.",
    "appearance.uploadButton": "Subir",
    "appearance.uploadTrust":
      "Instala solo temas de fuentes en las que confíes: el código de un tema corre dentro del servidor, con acceso total a él.",
    "appearance.uploaded":
      "Se subió {name} {version}. No se ha ejecutado nada de él: actívalo abajo para usarlo.",
    "appearance.alreadyUploaded":
      "{name} {version} ya se había subido con los mismos archivos: no cambió nada.",
    "appearance.uploadedBadge": "Subido",
    "appearance.needsInstall":
      "Necesita permiso para instalar código: esto ejecuta código subido que aún no ha corrido en este sitio.",
    "appearance.update": "Actualizar a {version}",
    "appearance.rollback": "Volver a {version}",
    "appearance.deleteVersions": "Borrar versiones anteriores",
    "appearance.versionTitle": "¿Usar {name} {version}?",
    "appearance.versionHelp":
      "No hace falta reiniciar. Si esta versión no carga, se sigue usando la actual.",
    "appearance.versionHelpInactive":
      "El tema no está activo: solo cambia la versión que usará, y ahora no se ejecuta nada de su código.",
    "appearance.versionNoChanges": "No cambia nada más en el contenido del sitio.",
    "appearance.versionTemplate": {
      one: "{count} entrada de {collection} usará la plantilla por defecto en lugar de «{template}»",
      other:
        "{count} entradas de {collection} usarán la plantilla por defecto en lugar de «{template}»",
    },
    "appearance.versionLocations": "Ubicaciones de menú de esta versión que ningún menú ocupa:",
    "appearance.versionTokens":
      "Tokens personalizados que no se usarán con esta versión (se conservan):",
    "appearance.confirmVersion": "Usar {version}",
    "appearance.deleteVersionsTitle": "¿Borrar las versiones anteriores de {name}?",
    "appearance.deleteVersionsList": "Se borran estas versiones: {versions}.",
    "appearance.deleteVersionsNone":
      "Ahora no se puede borrar ninguna versión anterior: están en uso hasta que se reinicie el servidor.",
    "appearance.deleteVersionsRollback": "Después no quedará ninguna versión a la que volver.",
    "appearance.confirmDeleteVersions": "Borrar",
    "appearance.cancelVersion": "Cancelar",
  },
});
