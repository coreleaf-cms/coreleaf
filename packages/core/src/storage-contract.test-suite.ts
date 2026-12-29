import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "./errors.ts";
import type { ByteSource, PutOptions, StorageDriver } from "./storage.ts";

/** A driver under test, and how to dispose of what it stored. */
export interface StorageFixture {
  storage: StorageDriver;
  cleanup(): Promise<void>;
}

const encoder = new TextEncoder();

async function* chunks(...parts: (string | Uint8Array)[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield typeof part === "string" ? encoder.encode(part) : part;
}

async function bytesOf(source: ByteSource): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const chunk of source) parts.push(chunk);
  return Buffer.concat(parts);
}

/** The options of a body, computed from its bytes. */
function optionsOf(content: string | Uint8Array, contentType = "text/plain"): PutOptions {
  const bytes = typeof content === "string" ? encoder.encode(content) : content;
  return {
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    contentType,
  };
}

/**
 * The behaviour every `StorageDriver` shares (ADR 0015, ADR 0023): the local
 * driver and the S3 driver run this same suite.
 */
export function describeStorageContract(name: string, setup: () => Promise<StorageFixture>): void {
  describe(`storage contract: ${name}`, () => {
    let fixture: StorageFixture;
    let storage: StorageDriver;

    beforeEach(async () => {
      fixture = await setup();
      storage = fixture.storage;
    });
    afterEach(async () => {
      await fixture.cleanup();
    });

    it("puts, gets, checks and deletes files under nested keys", async () => {
      await storage.put("2026/12/a.txt", chunks("hello ", "world"), optionsOf("hello world"));
      expect(await storage.exists("2026/12/a.txt")).toBe(true);
      expect(await storage.size?.("2026/12/a.txt")).toBe(11);
      const body = await storage.get("2026/12/a.txt");
      expect(body === null ? null : Buffer.from(await bytesOf(body)).toString()).toBe(
        "hello world",
      );
      await storage.delete("2026/12/a.txt");
      expect(await storage.exists("2026/12/a.txt")).toBe(false);
      expect(await storage.get("2026/12/a.txt")).toBeNull();
    });

    it("treats a missing key as absent, and deleting it as done", async () => {
      expect(await storage.get("2026/12/missing.txt")).toBeNull();
      expect(await storage.exists("2026/12/missing.txt")).toBe(false);
      expect(await storage.size?.("2026/12/missing.txt")).toBeNull();
      await storage.delete("2026/12/missing.txt");
    });

    it("does not treat the prefix of a key as a file", async () => {
      await storage.put("2026/12/a.txt", chunks("x"), optionsOf("x"));
      expect(await storage.get("2026/12")).toBeNull();
      expect(await storage.exists("2026/12")).toBe(false);
    });

    it("keeps binary content intact across many chunks", async () => {
      const content = new Uint8Array(300_000).map((_, index) => (index * 31) % 256);
      const parts = [0, 65_536, 131_072, 262_144].map((start, index, all) =>
        content.subarray(start, all[index + 1] ?? content.byteLength),
      );
      await storage.put("2026/12/big.bin", chunks(...parts), optionsOf(content, "image/png"));
      const body = await storage.get("2026/12/big.bin");
      expect(body === null ? null : Buffer.compare(await bytesOf(body), content)).toBe(0);
    });

    it("replaces the content of an existing key", async () => {
      await storage.put("2026/12/a.txt", chunks("first"), optionsOf("first"));
      await storage.put("2026/12/a.txt", chunks("second"), optionsOf("second"));
      const body = await storage.get("2026/12/a.txt");
      expect(body === null ? null : Buffer.from(await bytesOf(body)).toString()).toBe("second");
    });

    it("leaves nothing behind when the source fails", async () => {
      async function* failing(): AsyncGenerator<Uint8Array> {
        yield encoder.encode("partial");
        throw new Error("source failed");
      }
      await expect(
        storage.put("2026/12/b.txt", failing(), optionsOf("partial and more")),
      ).rejects.toThrow();
      expect(await storage.exists("2026/12/b.txt")).toBe(false);
    });

    it.each([
      ["shorter", "abc", optionsOf("abcd")],
      ["longer", "abcde", optionsOf("abcd")],
      ["different", "abcd", { ...optionsOf("abcd"), sha256: optionsOf("dcba").sha256 }],
    ])("refuses a body %s than declared and leaves nothing behind", async (_, content, options) => {
      await expect(storage.put("2026/12/c.txt", chunks(content), options)).rejects.toThrow();
      expect(await storage.exists("2026/12/c.txt")).toBe(false);
    });

    it.each([
      "",
      "/etc/passwd",
      "../outside.txt",
      "a/../../outside.txt",
      "a//b.txt",
      "./a.txt",
      "a\\b.txt",
      "a\0.txt",
    ])("rejects the key %j", async (key) => {
      await expect(storage.put(key, chunks("x"), optionsOf("x"))).rejects.toBeInstanceOf(
        ValidationError,
      );
      await expect(storage.get(key)).rejects.toBeInstanceOf(ValidationError);
      await expect(storage.exists(key)).rejects.toBeInstanceOf(ValidationError);
      await expect(storage.delete(key)).rejects.toBeInstanceOf(ValidationError);
    });
  });
}
