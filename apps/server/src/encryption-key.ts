import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type EncryptionKey, generateEncryptionKey, parseEncryptionKey } from "@coreleaf/core";

/** The key file in the data directory, written by the installer or `cli key generate` (ADR 0025). */
export const KEY_FILE = "encryption.key";

/** The key of the secrets and where it came from. */
export interface EncryptionKeyState {
  key: EncryptionKey | null;
  /** `env`: `CMS_ENCRYPTION_KEY`; `file`: the key file; `null`: neither. */
  source: "env" | "file" | null;
  /** Where the key file is, or would be. */
  file: string;
}

export function keyFileOf(dataDir: string): string {
  return resolve(join(dataDir, KEY_FILE));
}

/**
 * `CMS_ENCRYPTION_KEY` when set, else the key file of the data directory. A key
 * file that cannot be read as a key stops the boot: treating it as missing
 * would hide the secrets it encrypted.
 */
export function resolveEncryptionKey(env: string | undefined, dataDir: string): EncryptionKeyState {
  const file = keyFileOf(dataDir);
  if (env !== undefined) return { key: parseEncryptionKey(env), source: "env", file };
  if (!existsSync(file)) return { key: null, source: null, file };
  try {
    return { key: parseEncryptionKey(readFileSync(file, "utf8")), source: "file", file };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`The encryption key file ${file} is not a valid key: ${reason}`, {
      cause: error,
    });
  }
}

/**
 * Writes a new random key file, readable only by its owner (`600`). Refuses to
 * replace an existing file: that would orphan the secrets it encrypted.
 */
export function createKeyFile(dataDir: string): EncryptionKeyState {
  const file = keyFileOf(dataDir);
  mkdirSync(resolve(dataDir), { recursive: true });
  const text = generateEncryptionKey();
  writeFileSync(file, `${text}\n`, { mode: 0o600, flag: "wx" });
  // The mode of a new file is masked by the umask; make sure it is 600.
  chmodSync(file, 0o600);
  return { key: parseEncryptionKey(text), source: "file", file };
}
