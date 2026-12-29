// Secrets entered in the admin, encrypted in the database (ADR 0025).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT = "v1";

/** The key that encrypts secret settings, with the id stored next to each value. */
export interface EncryptionKey {
  /** The first bytes of the key's SHA-256, base64url: tells which key encrypted a value. */
  readonly id: string;
  readonly bytes: Uint8Array;
}

/** A secret setting stored encrypted: `{ "$encrypted": "v1:<keyId>:<iv>:<ciphertext and tag>" }`. */
export const EncryptedValueSchema = z.strictObject({
  $encrypted: z.string().regex(/^v1:[\w-]+:[\w-]+:[\w-]+$/),
});

export type EncryptedValue = z.infer<typeof EncryptedValueSchema>;

export function isEncryptedValue(value: unknown): value is EncryptedValue {
  return EncryptedValueSchema.safeParse(value).success;
}

/** Why an encrypted value cannot be read: no key, another key, or damaged data. */
export class DecryptionError extends Error {
  readonly reason: "noKey" | "otherKey" | "damaged";

  constructor(reason: DecryptionError["reason"], message: string) {
    super(message);
    this.name = "DecryptionError";
    this.reason = reason;
  }
}

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const fromBase64url = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

/** A key from its base64 text (`CMS_ENCRYPTION_KEY` or the key file); 32 bytes. */
export function parseEncryptionKey(text: string): EncryptionKey {
  const trimmed = text.trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) {
    throw new Error("The encryption key must be base64 text");
  }
  const bytes = new Uint8Array(Buffer.from(trimmed, "base64"));
  if (bytes.length !== KEY_BYTES) {
    throw new Error(
      `The encryption key must be ${KEY_BYTES} bytes in base64 (it has ${bytes.length})`,
    );
  }
  const id = base64url(createHash("sha256").update(bytes).digest().subarray(0, 6));
  return { id, bytes };
}

/** A new random key, as base64 text for `CMS_ENCRYPTION_KEY` or the key file. */
export function generateEncryptionKey(): string {
  return randomBytes(KEY_BYTES).toString("base64");
}

/**
 * Encrypts a secret setting. The setting's name is the additional
 * authenticated data, so a value copied to another setting does not decrypt.
 */
export function encryptSecret(
  key: EncryptionKey,
  setting: string,
  plaintext: string,
): EncryptedValue {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key.bytes, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(setting, "utf8"));
  const sealed = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return { $encrypted: [FORMAT, key.id, base64url(iv), base64url(sealed)].join(":") };
}

/** Decrypts a secret setting stored by `encryptSecret`. */
export function decryptSecret(
  key: EncryptionKey | null,
  setting: string,
  value: EncryptedValue,
): string {
  const [format, keyId, iv, sealed] = value.$encrypted.split(":");
  if (format !== FORMAT || keyId === undefined || iv === undefined || sealed === undefined) {
    throw new DecryptionError("damaged", `The stored value of "${setting}" is damaged`);
  }
  if (key === null) {
    throw new DecryptionError(
      "noKey",
      `The secret "${setting}" is encrypted, and there is no encryption key`,
    );
  }
  if (keyId !== key.id) {
    throw new DecryptionError(
      "otherKey",
      `The secret "${setting}" was encrypted with another key (${keyId}); the current key is ${key.id}`,
    );
  }
  const bytes = fromBase64url(sealed);
  if (bytes.length < TAG_BYTES) {
    throw new DecryptionError("damaged", `The stored value of "${setting}" is damaged`);
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, key.bytes, fromBase64url(iv), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(setting, "utf8"));
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
    return Buffer.concat([
      decipher.update(bytes.subarray(0, bytes.length - TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new DecryptionError(
      "damaged",
      `The stored value of "${setting}" does not decrypt: it is damaged or belongs to another setting`,
    );
  }
}
