import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ValidationError } from "./errors.ts";
import { assertStorageKey, createLocalStorage } from "./storage.ts";
import { describeStorageContract } from "./storage-contract.test-suite.ts";

describeStorageContract("local", async () => {
  const root = mkdtempSync(join(tmpdir(), "cms-storage-"));
  return {
    storage: createLocalStorage({ root }),
    cleanup: async () => rmSync(root, { recursive: true, force: true }),
  };
});

describe("local storage", () => {
  it("leaves no partial file in the folder when a put fails", async () => {
    const root = mkdtempSync(join(tmpdir(), "cms-storage-"));
    try {
      const storage = createLocalStorage({ root });
      async function* one(): AsyncGenerator<Uint8Array> {
        yield new TextEncoder().encode("x");
      }
      await storage.put("2026/12/a.txt", one(), {
        size: 1,
        sha256: createHash("sha256").update("x").digest("hex"),
        contentType: "text/plain",
      });
      async function* failing(): AsyncGenerator<Uint8Array> {
        yield new TextEncoder().encode("partial");
        throw new Error("too large");
      }
      await expect(
        storage.put("2026/12/b.txt", failing(), {
          size: 99,
          sha256: "0",
          contentType: "text/plain",
        }),
      ).rejects.toThrow("too large");
      expect(readdirSync(join(root, "2026", "12"))).toEqual(["a.txt"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(["a//b.txt", "../outside.txt"])("assertStorageKey rejects %j", (key) => {
    expect(() => assertStorageKey(key)).toThrow(ValidationError);
  });
});
