import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/** Temporary files older than this are left over from a crash (ADR 0023). */
export const STALE_TEMP_FILE_MS = 60 * 60 * 1000;

const SUFFIX = ".upload";

/**
 * A folder for the temporary files of uploads (ADR 0023): `<dataDir>/tmp`,
 * with permissions `700`. Each instance names its files with its own prefix
 * (the pid and a random value), so two processes sharing the folder never
 * pick the same name.
 */
export interface TempFolder {
  readonly path: string;
  /** A new, unused file path inside the folder; the folder is created if needed. */
  next(): Promise<string>;
}

export function createTempFolder(path: string): TempFolder {
  const prefix = `${process.pid}-${randomBytes(6).toString("hex")}`;
  let counter = 0;
  let ready: Promise<void> | null = null;
  const prepare = async () => {
    await mkdir(path, { recursive: true, mode: 0o700 });
    // `mode` only applies to a folder mkdir creates.
    await chmod(path, 0o700);
  };
  return {
    path,
    async next() {
      ready ??= prepare().catch((error: unknown) => {
        ready = null;
        throw error;
      });
      await ready;
      counter += 1;
      return join(path, `${prefix}-${counter}${SUFFIX}`);
    },
  };
}

/**
 * Removes the temporary files of uploads older than `olderThanMs` (one hour by
 * default), left by a process that stopped mid-upload. Younger files may be
 * uploads in progress of another process, and are kept. Returns how many were
 * removed; a missing folder removes nothing.
 */
export async function removeStaleTempFiles(
  path: string,
  options: { olderThanMs?: number; now?: Date } = {},
): Promise<number> {
  const limit = (options.now ?? new Date()).getTime() - (options.olderThanMs ?? STALE_TEMP_FILE_MS);
  let names: string[];
  try {
    names = await readdir(path);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return 0;
    throw error;
  }
  let removed = 0;
  for (const name of names) {
    if (!name.endsWith(SUFFIX)) continue;
    const file = join(path, name);
    try {
      const info = await stat(file);
      if (!info.isFile() || info.mtimeMs >= limit) continue;
      await rm(file, { force: true });
      removed += 1;
    } catch (error) {
      if ((error as { code?: unknown }).code !== "ENOENT") throw error;
    }
  }
  return removed;
}
