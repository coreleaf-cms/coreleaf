import { registerMessages } from "@coreleaf/admin-ui";

/**
 * Texts of the copy made before the last core migrations, on the System page (ADR 0056). A
 * namespace of their own, loaded with that screen, so the initial chunk keeps its budget.
 */
export const migrationCopyMessages = registerMessages("migration-copy", {
  en: {
    "system.migrationCopy": "Copy before the last update",
    "system.migrationCopyHelp":
      "Before an update changes the database, the server copies it, and keeps the last three copies. To go back, stop the server, put the copy in place of the database and start the previous version.",
    "system.noMigrationCopy": "No update has changed the database since copies started.",
    "system.migrationCopyWhen": {
      one: "{date}: from {from} to {to}, {count} change to the database.",
      other: "{date}: from {from} to {to}, {count} changes to the database.",
    },
    "system.migrationCopyFile": "File: {file}",
  },
  es: {
    "system.migrationCopy": "Copia antes de la última actualización",
    "system.migrationCopyHelp":
      "Antes de que una actualización cambie la base de datos, el servidor la copia y guarda las tres últimas copias. Para volver atrás, detén el servidor, pon la copia en lugar de la base de datos y arranca la versión anterior.",
    "system.noMigrationCopy":
      "Ninguna actualización ha cambiado la base de datos desde que se hacen copias.",
    "system.migrationCopyWhen": {
      one: "{date}: de {from} a {to}, {count} cambio en la base de datos.",
      other: "{date}: de {from} a {to}, {count} cambios en la base de datos.",
    },
    "system.migrationCopyFile": "Archivo: {file}",
  },
});
