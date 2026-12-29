import { describe, expect, it } from "vitest";
import {
  DecryptionError,
  decryptSecret,
  encryptSecret,
  generateEncryptionKey,
  isEncryptedValue,
  parseEncryptionKey,
} from "./encryption.ts";

const key = parseEncryptionKey(generateEncryptionKey());

function reasonOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof DecryptionError ? error.reason : "other";
  }
  return undefined;
}

describe("secret encryption", () => {
  it("round-trips a value, with a new IV each time", () => {
    const a = encryptSecret(key, "smtp.password", "hunter2");
    const b = encryptSecret(key, "smtp.password", "hunter2");
    expect(isEncryptedValue(a)).toBe(true);
    expect(a.$encrypted).toMatch(new RegExp(`^v1:${key.id}:`));
    expect(a.$encrypted).not.toBe(b.$encrypted);
    expect(a.$encrypted).not.toContain("hunter2");
    expect(decryptSecret(key, "smtp.password", a)).toBe("hunter2");
    const unicode = encryptSecret(key, "smtp.password", "ñandú 🔑");
    expect(decryptSecret(key, "smtp.password", unicode)).toBe("ñandú 🔑");
  });

  it("binds a value to its setting", () => {
    const value = encryptSecret(key, "smtp.password", "hunter2");
    expect(reasonOf(() => decryptSecret(key, "s3.secretKey", value))).toBe("damaged");
  });

  it("tells a missing key from another key and from damaged data", () => {
    const value = encryptSecret(key, "smtp.password", "hunter2");
    const other = parseEncryptionKey(generateEncryptionKey());
    expect(reasonOf(() => decryptSecret(null, "smtp.password", value))).toBe("noKey");
    expect(reasonOf(() => decryptSecret(other, "smtp.password", value))).toBe("otherKey");
    const [format, id, iv, sealed = ""] = value.$encrypted.split(":");
    const flipped = `${sealed.slice(0, -2)}${sealed.endsWith("AA") ? "BB" : "AA"}`;
    expect(
      reasonOf(() =>
        decryptSecret(key, "smtp.password", { $encrypted: [format, id, iv, flipped].join(":") }),
      ),
    ).toBe("damaged");
  });

  it("accepts only 32-byte base64 keys, and derives a stable id", () => {
    const text = generateEncryptionKey();
    expect(parseEncryptionKey(text).id).toBe(parseEncryptionKey(` ${text}\n`).id);
    expect(() => parseEncryptionKey(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
    expect(() => parseEncryptionKey("not a key!")).toThrow(/base64/);
  });

  it("recognizes only the stored shape", () => {
    expect(isEncryptedValue({ $encrypted: "v1:a:b:c" })).toBe(true);
    expect(isEncryptedValue({ $env: "SMTP_PASSWORD" })).toBe(false);
    expect(isEncryptedValue("v1:a:b:c")).toBe(false);
  });
});
