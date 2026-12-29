import { CMS_VERSION, SYSTEM_ACTOR } from "@coreleaf/core";
import { sqliteFileOf } from "@coreleaf/db";
import type { Server } from "../boot.ts";
import type { BackupSource } from "./create.ts";

/** Why a site cannot be backed up by the CMS: a Postgres database. */
export const POSTGRES_BACKUP_REFUSED =
  "The CMS backs up a SQLite site only. For Postgres, back up the database with pg_dump and copy the data folder (CMS_DATA_DIR): the guide Backups and restore says how.";

/**
 * What a backup of this site reads (ADR 0060): the files it holds, the
 * packages in use, and the manifest's facts. Fails on Postgres, and when the
 * theme in use is not the one the site asks for (its package is broken or gone).
 */
export async function backupSourceOf(server: Server): Promise<BackupSource> {
  const databaseFile = sqliteFileOf(server.database);
  if (databaseFile === null) throw new Error(POSTGRES_BACKUP_REFUSED);
  const access = { actor: SYSTEM_ACTOR };
  const plugins = (await server.plugins.list(access)).filter(
    (plugin) => plugin.status !== "available",
  );
  const packagesInUse: BackupSource["packagesInUse"][number][] = [];
  for (const plugin of plugins) {
    if (!plugin.uploaded || plugin.status !== "active") continue;
    if (plugin.version === null) {
      throw new Error(
        `The plugin ${plugin.name} is active, but its package is missing: the backup stopped, since a restore would start without it.`,
      );
    }
    packagesInUse.push({ kind: "plugin", name: plugin.name, version: plugin.version });
  }
  const theme = server.themes.active();
  const requested = server.themes.requested();
  if (theme === null || theme.name !== requested) {
    throw new Error(
      `The site asks for the theme ${requested}, which does not load: the backup stopped, since a restore would start without it. System says why.`,
    );
  }
  if (theme.root.startsWith(`${server.dataDir}/themes/`)) {
    packagesInUse.push({ kind: "theme", name: theme.name, version: theme.version });
  }
  const snapshot = await server.config.snapshot(access);
  return {
    databaseFile,
    dataDir: server.dataDir,
    uploadsDir: server.uploadsDir,
    siteConfigFile: server.siteConfigFile,
    storage: server.storage,
    configFiles: snapshot.files,
    packagesInUse,
    manifest: {
      coreVersion: CMS_VERSION,
      plugins: plugins.map((plugin) => ({
        name: plugin.name,
        version: plugin.version,
        status: plugin.status,
        uploaded: plugin.uploaded,
      })),
      theme: { name: theme.name, version: theme.version },
      encryptionKeyId: server.encryption.key?.id ?? null,
      environment: server.siteEnvironment,
    },
  };
}
