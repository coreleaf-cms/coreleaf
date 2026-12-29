import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConflictError, ValidationError } from "./errors.ts";
import { createPackageStore } from "./package-store.ts";
import { type FixtureEntry, writeZip } from "./zip-fixture.test-data.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const VERSIONS = { coreVersion: "0.3.0", preactVersion: "11.2.0" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "cms-store-"));
  dirs.push(dir);
  const dataDir = join(dir, "data");
  const store = createPackageStore({ dataDir, versions: VERSIONS });
  let n = 0;
  const zip = (entries: readonly FixtureEntry[]) => writeZip(join(dir, `up-${n++}.zip`), entries);
  return { dataDir, store, zip };
}

function plugin(version: string, code = "export default {};\n"): FixtureEntry[] {
  return [
    {
      name: "package.json",
      data: JSON.stringify({ name: "@acme/notes", version, type: "module" }),
    },
    {
      name: "plugin.json",
      data: JSON.stringify({
        name: "@acme/notes",
        version,
        engines: { cms: ">=0.1.0" },
        entry: "./dist/index.js",
        label: { label: "Notes" },
      }),
    },
    { name: "dist/index.js", data: code },
  ];
}

const none = { declared: () => false };

describe("the uploaded packages (ADR 0044)", () => {
  it("keeps each version in a folder of its own, listed newest first", async () => {
    const { dataDir, store, zip } = setup();
    const first = await store.store(zip(plugin("1.0.0")), none);
    expect(first).toMatchObject({
      status: "stored",
      version: { kind: "plugin", name: "@acme/notes", version: "1.0.0" },
    });
    expect(first.version.root).toBe(join(dataDir, "plugins", "@acme/notes", "1.0.0"));
    expect(existsSync(join(first.version.root, "dist", "index.js"))).toBe(true);
    await store.store(zip(plugin("1.10.0")), none);
    await store.store(zip(plugin("1.2.0")), none);
    expect(store.versions("plugin", "@acme/notes").map((item) => item.version)).toEqual([
      "1.10.0",
      "1.2.0",
      "1.0.0",
    ]);
    expect(store.versions("theme")).toEqual([]);
    // Nothing is left in the temporary folder.
    expect(readdirSync(join(dataDir, "tmp", "packages"))).toEqual([]);
  });

  it("answers 'already stored' for the same files, and refuses other files under a kept version", async () => {
    const { store, zip } = setup();
    await store.store(zip(plugin("1.0.0")), none);
    await expect(store.store(zip(plugin("1.0.0")), none)).resolves.toMatchObject({
      status: "alreadyStored",
    });
    const other = store.store(zip(plugin("1.0.0", "export default { changed: true };\n")), none);
    await expect(other).rejects.toBeInstanceOf(ConflictError);
    await expect(other).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: "version_exists" })],
    });
  });

  it("refuses a zip whose manifest is invalid, keeping nothing", async () => {
    const { dataDir, store, zip } = setup();
    const entries = plugin("1.0.0").map((entry) =>
      entry.name === "plugin.json"
        ? { ...entry, data: JSON.stringify({ name: "@acme/notes", version: "1.0.0" }) }
        : entry,
    );
    const refused = await store.store(zip(entries), none).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ValidationError);
    expect((refused as ValidationError).issues[0]?.message).toMatch(/plugin\.json/);
    expect(existsSync(join(dataDir, "plugins", "@acme/notes"))).toBe(false);
  });

  it("refuses a package cms.config.ts declares, before keeping anything", async () => {
    const { dataDir, store, zip } = setup();
    const declared = store.store(zip(plugin("1.0.0")), {
      declared: (kind, name) => kind === "plugin" && name === "@acme/notes",
    });
    await expect(declared).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: "package_declared" })],
    });
    expect(existsSync(join(dataDir, "plugins", "@acme/notes"))).toBe(false);
  });

  it("refuses a second upload or update of the same package while one runs", async () => {
    const { store } = setup();
    let release = (): void => {};
    const first = store.locked("@acme/notes", () => new Promise<void>((done) => (release = done)));
    await expect(store.locked("@acme/notes", async () => "second")).rejects.toMatchObject({
      details: { reason: "package_busy" },
    });
    await expect(store.locked("@acme/other", async () => "other")).resolves.toBe("other");
    release();
    await first;
    await expect(store.locked("@acme/notes", async () => "after")).resolves.toBe("after");
  });

  it("ignores a version folder without its record, and empties the temporary folder", async () => {
    const { dataDir, store } = setup();
    mkdirSync(join(dataDir, "plugins", "@acme", "notes", "2.0.0"), { recursive: true });
    mkdirSync(join(dataDir, "tmp", "packages", "left-by-a-crash"), { recursive: true });
    expect(store.versions("plugin")).toEqual([]);
    await store.cleanTemp();
    expect(existsSync(join(dataDir, "tmp", "packages"))).toBe(false);
  });
});
