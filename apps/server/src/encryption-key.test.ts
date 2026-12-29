import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { encryptSecret, generateEncryptionKey, parseEncryptionKey } from "@coreleaf/core";
import { sessionOf, writeSetting } from "@coreleaf/db";
import { describe, expect, it } from "vitest";
import { createServer } from "./boot.ts";
import { run } from "./cli.ts";
import { loadConfig } from "./config.ts";
import { createKeyFile, keyFileOf, resolveEncryptionKey } from "./encryption-key.ts";
import { SECRET, testFolder } from "./test-helpers.ts";

describe("the encryption key", () => {
  it("comes from CMS_ENCRYPTION_KEY first, then from the key file", () => {
    const dir = testFolder();
    expect(resolveEncryptionKey(undefined, dir)).toEqual({
      key: null,
      source: null,
      file: keyFileOf(dir),
    });
    const created = createKeyFile(dir);
    expect(resolveEncryptionKey(undefined, dir)).toMatchObject({
      source: "file",
      key: { id: created.key?.id },
    });
    const env = generateEncryptionKey();
    expect(resolveEncryptionKey(env, dir)).toMatchObject({
      source: "env",
      key: { id: parseEncryptionKey(env).id },
    });
  });

  it("is written readable only by its owner, and never replaced", () => {
    const dir = join(testFolder(), "data");
    const { file } = createKeyFile(dir);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const text = readFileSync(file, "utf8");
    expect(() => createKeyFile(dir)).toThrow(/EEXIST/);
    expect(readFileSync(file, "utf8")).toBe(text);
  });

  it("stops the boot when the key file is not a key", () => {
    const dir = testFolder();
    writeFileSync(keyFileOf(dir), "not a key");
    expect(() => resolveEncryptionKey(undefined, dir)).toThrow(/is not a valid key/);
  });
});

describe("cli key generate", () => {
  const none = () => Readable.from([]);
  const envOf = (dir: string) => ({ CMS_AUTH_SECRET: SECRET, CMS_DATA_DIR: dir });

  it("creates the key file once", async () => {
    const dir = testFolder();
    const created = await run(["key", "generate"], envOf(dir), none());
    expect(created.exitCode).toBe(0);
    expect(created.output).toMatch(/Created the encryption key file .*encryption\.key/);
    expect(existsSync(keyFileOf(dir))).toBe(true);
    await expect(run(["key", "generate"], envOf(dir), none())).rejects.toThrow(
      /The key file exists/,
    );
  });

  it("refuses when the environment gives the key", async () => {
    const env = { ...envOf(testFolder()), CMS_ENCRYPTION_KEY: generateEncryptionKey() };
    await expect(run(["key", "generate"], env, none())).rejects.toThrow(
      /CMS_ENCRYPTION_KEY is set/,
    );
  });

  it("refuses when encrypted secrets would be orphaned", async () => {
    const dir = testFolder();
    const server = await createServer(loadConfig(envOf(dir)), {
      logger: { info: () => {}, warn: () => {} },
      adminDir: null,
    });
    const lost = parseEncryptionKey(generateEncryptionKey());
    await writeSetting(
      sessionOf(server.database),
      "smtp.password",
      encryptSecret(lost, "smtp.password", "hunter2"),
    );
    await server.close();
    await expect(run(["key", "generate"], envOf(dir), none())).rejects.toThrow(
      /secrets encrypted with a key that is missing \(smtp\.password\)/,
    );
    expect(existsSync(keyFileOf(dir))).toBe(false);
  });
});
