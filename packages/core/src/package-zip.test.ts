import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ValidationError } from "./errors.ts";
import {
  extractPackageZip,
  PACKAGE_FILE_MAX_BYTES,
  PACKAGE_MAX_BYTES,
  PACKAGE_MAX_ENTRIES,
  readUploadedPackage,
} from "./package-zip.ts";
import { type FixtureEntry, writeZip } from "./zip-fixture.test-data.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-zip-"));
  dirs.push(dir);
  return dir;
}

async function extract(entries: readonly FixtureEntry[]) {
  const dir = folder();
  return {
    dir,
    result: await extractPackageZip(writeZip(join(dir, "up.zip"), entries), join(dir, "out")),
  };
}

async function refusal(
  entries: readonly FixtureEntry[],
): Promise<{ code: string; message: string; dir: string }> {
  const dir = folder();
  const zip = writeZip(join(dir, "up.zip"), entries);
  try {
    await extractPackageZip(zip, join(dir, "out"));
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    const [issue] = (error as ValidationError).issues;
    // Nothing is left behind.
    expect(existsSync(join(dir, "out"))).toBe(false);
    return { code: issue?.code ?? "", message: issue?.message ?? "", dir };
  }
  throw new Error("expected a refusal");
}

const MANIFEST = { name: "plugin.json", data: '{"name":"x"}' };

describe("a package uploaded as a zip (ADR 0044)", () => {
  it("is extracted, from its single top folder, with a hash of its files that ignores the zip", async () => {
    const files = [
      { name: "acme-1.0.0/" },
      { name: "acme-1.0.0/plugin.json", data: '{"name":"x"}' },
      { name: "acme-1.0.0/dist/index.js", data: "export default {};\n" },
    ];
    const { dir, result } = await extract(files);
    expect(result.root).toBe(join(dir, "out", "acme-1.0.0/"));
    expect(result.files).toEqual(["dist/index.js", "plugin.json"]);
    expect(readFileSync(join(result.root, "dist/index.js"), "utf8")).toBe("export default {};\n");
    // The same files, stored instead of deflated, in another order, without a top folder.
    const again = await extract([
      { name: "plugin.json", data: '{"name":"x"}', method: 0 },
      { name: "dist/index.js", data: "export default {};\n", method: 0 },
    ]);
    expect(again.result.hash).toBe(result.hash);
    const other = await extract([{ name: "plugin.json", data: '{"name":"y"}' }]);
    expect(other.result.hash).not.toBe(result.hash);
  });

  it.each<[string, FixtureEntry[], string]>([
    ["path traversal", [MANIFEST, { name: "../evil.js", data: "x" }], "zip_path_traversal"],
    [
      "a nested traversal",
      [MANIFEST, { name: "a/../../evil.js", data: "x" }],
      "zip_path_traversal",
    ],
    ["a '.' component", [MANIFEST, { name: "a/./b.js", data: "x" }], "zip_path_traversal"],
    ["an absolute path", [MANIFEST, { name: "/etc/passwd", data: "x" }], "zip_absolute_path"],
    ["a drive letter", [MANIFEST, { name: "C:/evil.js", data: "x" }], "zip_absolute_path"],
    ["a backslash", [MANIFEST, { name: "dist\\index.js", data: "x" }], "zip_backslash"],
    ["a NUL character", [MANIFEST, { name: "index.js\0.png", data: "x" }], "zip_nul"],
    [
      "an empty component",
      [MANIFEST, { name: "dist//index.js", data: "x" }],
      "zip_empty_component",
    ],
    [
      "a symlink",
      [MANIFEST, { name: "link.js", data: "../../etc/passwd", mode: 0o120777 }],
      "zip_symlink",
    ],
    ["a FIFO", [MANIFEST, { name: "pipe", data: "", mode: 0o010644 }], "zip_special_file"],
    ["a device", [MANIFEST, { name: "disk", data: "", mode: 0o060644 }], "zip_special_file"],
    [
      "names equal without case",
      [MANIFEST, { name: "A.js", data: "1" }, { name: "a.js", data: "2" }],
      "zip_duplicate_name",
    ],
    [
      "names equal in NFC",
      [MANIFEST, { name: "caf\u00e9.js", data: "1" }, { name: "cafe\u0301.js", data: "2" }],
      "zip_duplicate_name",
    ],
    [
      "an encrypted file",
      [MANIFEST, { name: "secret.js", data: "x", flags: 0x1 }],
      "zip_encrypted",
    ],
  ])("refuses %s", async (_case, entries, code) => {
    expect((await refusal(entries)).code).toBe(code);
  });

  it("refuses too many files, a file or a package too large, and a size the headers lie about", async () => {
    const many = Array.from({ length: PACKAGE_MAX_ENTRIES + 1 }, (_, i) => ({
      name: `f${i}.txt`,
      data: "",
    }));
    expect((await refusal(many)).code).toBe("zip_too_many_files");

    const declaredLarge = [
      MANIFEST,
      { name: "big.bin", data: "x", declaredSize: PACKAGE_FILE_MAX_BYTES + 1 },
    ];
    expect((await refusal(declaredLarge)).code).toBe("zip_file_too_large");

    const chunk = Buffer.alloc(PACKAGE_FILE_MAX_BYTES - 1, 7);
    const count = Math.ceil(PACKAGE_MAX_BYTES / chunk.length) + 1;
    const total = Array.from({ length: count }, (_, i) => ({ name: `part${i}.bin`, data: chunk }));
    expect((await refusal(total)).code).toBe("zip_too_large");

    // The headers say 10 bytes; the data inflates to more: counted, not trusted.
    const lying = [MANIFEST, { name: "small.txt", data: "a".repeat(5000), declaredSize: 10 }];
    expect(["zip_invalid", "zip_file_too_large"]).toContain((await refusal(lying)).code);
  });

  it("refuses a zip bomb by the bytes it really inflates to", async () => {
    // 2 MiB of zeros deflate to about 2 KiB: past the floor, more than 100 times its size.
    const bomb = [MANIFEST, { name: "zeros.bin", data: Buffer.alloc(2 * 1024 * 1024) }];
    const { code, message } = await refusal(bomb);
    expect(code).toBe("zip_bomb");
    expect(message).toContain("zeros.bin");
  });

  it("refuses what is not a zip, and never removes a folder it did not create", async () => {
    const dir = folder();
    const notZip = join(dir, "x.zip");
    rmSync(notZip, { force: true });
    await import("node:fs").then(({ writeFileSync }) => writeFileSync(notZip, "not a zip"));
    await expect(extractPackageZip(notZip, join(dir, "out"))).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: "zip_invalid" })],
    });
    const existing = join(dir, "kept");
    mkdirSync(existing);
    const zip = writeZip(join(dir, "ok.zip"), [MANIFEST]);
    await expect(extractPackageZip(zip, existing)).rejects.toThrow();
    expect(existsSync(existing)).toBe(true);
  });

  describe("checked as an upload", () => {
    const VERSIONS = { coreVersion: "0.3.0", preactVersion: "11.2.0" };
    const pkg = (version = "1.0.0") => ({
      name: "package.json",
      data: JSON.stringify({ name: "@acme/notes", version, type: "module" }),
    });
    const manifest = (extra: Record<string, unknown> = {}) => ({
      name: "plugin.json",
      data: JSON.stringify({
        name: "@acme/notes",
        version: "1.0.0",
        engines: { cms: ">=0.1.0" },
        entry: "./dist/index.js",
        label: { label: "Notes" },
        ...extra,
      }),
    });
    const ENTRY = { name: "dist/index.js", data: 'import { z } from "zod";\nexport default {};\n' };

    async function upload(entries: readonly FixtureEntry[]) {
      const dir = folder();
      const dest = join(dir, "out");
      const result = readUploadedPackage(writeZip(join(dir, "up.zip"), entries), dest, VERSIONS);
      return { dest, result };
    }

    it("gives its kind, name, version and hash", async () => {
      const { result } = await upload([pkg(), manifest(), ENTRY]);
      await expect(result).resolves.toMatchObject({
        kind: "plugin",
        name: "@acme/notes",
        version: "1.0.0",
        hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
    });

    it.each<[string, FixtureEntry[], RegExp]>([
      [
        "an invalid manifest",
        [pkg(), { name: "plugin.json", data: "{ not json" }, ENTRY],
        /plugin\.json/,
      ],
      [
        "an incompatible engines.cms",
        [pkg(), manifest({ engines: { cms: ">=9.0.0" } }), ENTRY],
        /9\.0\.0/,
      ],
      [
        "server code that imports what the server does not share",
        [
          pkg(),
          manifest(),
          { name: "dist/index.js", data: 'import x from "left-pad";\nexport default {};\n' },
        ],
        /^\.\/dist\/index\.js:1:1: "left-pad" is not shared by the server: bundle left-pad/,
      ],
      ["no manifest", [pkg(), ENTRY], /neither theme\.json nor plugin\.json/],
    ])("refuses %s, and leaves nothing behind", async (_case, entries, message) => {
      const { dest, result } = await upload(entries);
      await expect(result).rejects.toMatchObject({
        issues: [
          expect.objectContaining({
            code: "package_invalid",
            message: expect.stringMatching(message),
          }),
        ],
      });
      expect(existsSync(dest)).toBe(false);
    });
  });
});
