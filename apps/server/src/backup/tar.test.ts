import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTarWriter } from "./tar.ts";
import { readTarGz, type TarEntry } from "./tar-read.ts";

const folders: string[] = [];
const temp = () => {
  const folder = mkdtempSync(join(tmpdir(), "cms-tar-"));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const bytes = (text: string) => new TextEncoder().encode(text);
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

async function* chunks(data: Uint8Array, size: number) {
  for (let at = 0; at < data.length; at += size) {
    yield data.subarray(at, at + size);
    await Promise.resolve();
  }
}

describe("the backup's tar.gz (ADR 0060)", () => {
  it("opens with the system's tar: long and non-ASCII paths, folders, and the bytes as written", async () => {
    const dir = temp();
    const file = join(dir, "copy.tar.gz");
    const long = `media/${"a".repeat(80)}/${"b".repeat(90)}/${"c".repeat(120)}.txt`;
    const unicode = "media/años/foto-ñandú-日本.txt";
    const big = new Uint8Array(1_500_000).map((_, i) => i % 251);
    const writer = createTarWriter(file, new Date("2026-12-22T10:00:00Z"));
    await writer.folder("media");
    const hashes = [
      await writer.file({ path: "manifest.json", size: 2, body: bytes("{}") }),
      await writer.file({ path: long, size: 4, body: bytes("long") }),
      await writer.file({ path: unicode, size: 7, body: bytes("unicode") }),
      await writer.file({ path: "media/big.bin", size: big.length, body: chunks(big, 65_536) }),
    ];
    await writer.finish();
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(hashes[0]).toBe(sha256(bytes("{}")));
    expect(hashes[3]).toBe(sha256(big));

    const out = join(dir, "out");
    execFileSync("mkdir", [out]);
    execFileSync("tar", ["-xzf", file, "-C", out]);
    expect(readFileSync(join(out, "manifest.json"), "utf8")).toBe("{}");
    expect(readFileSync(join(out, long), "utf8")).toBe("long");
    expect(readFileSync(join(out, unicode), "utf8")).toBe("unicode");
    expect(sha256(readFileSync(join(out, "media/big.bin")))).toBe(sha256(big));
    const listed = execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).split("\n");
    expect(listed[0]).toBe("media/");
    expect(listed[1]).toBe("manifest.json");
  });

  it("fails, and leaves no file, when a file's bytes are not its size", async () => {
    const dir = temp();
    const file = join(dir, "copy.tar.gz");
    const writer = createTarWriter(file, new Date());
    await expect(writer.file({ path: "a.txt", size: 3, body: bytes("ab") })).rejects.toThrow(
      "a.txt changed while it was copied",
    );
    writer.abort();
    expect(() => statSync(file)).toThrow();
  });

  it("refuses to write over a file", () => {
    const dir = temp();
    const file = join(dir, "copy.tar.gz");
    createTarWriter(file, new Date()).abort();
    execFileSync("touch", [file]);
    expect(() => createTarWriter(file, new Date())).toThrow(/EEXIST/);
  });
});

async function entriesOf(file: string) {
  const out: { path: string; folder: boolean; text: string }[] = [];
  for await (const entry of readTarGz(file)) {
    const chunks: Uint8Array[] = [];
    for await (const chunk of entry.body) chunks.push(chunk);
    out.push({
      path: entry.path,
      folder: entry.folder,
      text: Buffer.concat(chunks).toString("utf8"),
    });
  }
  return out;
}

async function archive(entries: readonly { path: string; text: string }[]) {
  const file = join(temp(), "copy.tar.gz");
  const writer = createTarWriter(file, new Date());
  for (const { path, text } of entries) {
    await writer.file({ path, size: Buffer.byteLength(text), body: bytes(text) });
  }
  await writer.finish();
  return file;
}

describe("reading a backup's tar.gz (ADR 0060)", () => {
  it("reads back what was written: long and non-ASCII paths, folders, empty files", async () => {
    const file = join(temp(), "copy.tar.gz");
    const long = `media/${"a".repeat(150)}/${"b".repeat(120)}.txt`;
    const writer = createTarWriter(file, new Date());
    await writer.folder("media");
    await writer.file({ path: long, size: 4, body: bytes("long") });
    await writer.file({ path: "media/ñandú.txt", size: 0, body: bytes("") });
    await writer.file({ path: "manifest.json", size: 2, body: bytes("{}") });
    await writer.finish();
    expect(await entriesOf(file)).toEqual([
      { path: "media", folder: true, text: "" },
      { path: long, folder: false, text: "long" },
      { path: "media/ñandú.txt", folder: false, text: "" },
      { path: "manifest.json", folder: false, text: "{}" },
    ]);
  });

  it("refuses a path that climbs out or is absolute", async () => {
    for (const path of ["../evil.txt", "media/../../evil.txt", "/etc/evil", "media//x", "./x"]) {
      const file = await archive([{ path, text: "x" }]);
      await expect(entriesOf(file), path).rejects.toThrow("a path that is not allowed");
    }
  });

  it("refuses a link, as the system's tar writes one", async () => {
    const dir = temp();
    mkdirSync(join(dir, "site"));
    writeFileSync(join(dir, "site", "a.txt"), "a");
    symlinkSync("/etc/passwd", join(dir, "site", "link"));
    const file = join(dir, "links.tar.gz");
    execFileSync("tar", ["-czf", file, "-C", dir, "site"]);
    await expect(entriesOf(file)).rejects.toThrow("The archive holds a link");
  });

  it("refuses a truncated or damaged archive", async () => {
    const file = await archive([
      { path: "manifest.json", text: "{}" },
      { path: "media/big.txt", text: "x".repeat(200_000) },
    ]);
    const size = statSync(file).size;
    truncateSync(file, Math.floor(size / 2));
    await expect(entriesOf(file)).rejects.toThrow(/truncated|damaged/);
    writeFileSync(file, "not a gzip at all");
    await expect(entriesOf(file)).rejects.toThrow("The archive is damaged");
  });

  it("asks for a file's body to be read before the next entry", async () => {
    const file = await archive([
      { path: "a.txt", text: "a" },
      { path: "b.txt", text: "b" },
    ]);
    const entries: TarEntry[] = [];
    await expect(
      (async () => {
        for await (const entry of readTarGz(file)) entries.push(entry);
      })(),
    ).rejects.toThrow("must be read before the next entry");
  });
});
