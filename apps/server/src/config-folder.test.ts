import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { readConfigFolder, slugsInConfigFolder, writeConfigFolder } from "./config-folder.ts";
import { testFolder } from "./test-helpers.ts";

const managed = (slug: string) => `${JSON.stringify({ formatVersion: 1, collection: { slug } })}\n`;

function put(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

describe("config folder", () => {
  it("replaces the config files, keeping files it does not recognize", async () => {
    const root = join(testFolder(), "config");
    put(root, "README.md", "How we manage config\n");
    put(root, "collections/old.json", managed("old"));
    put(root, "collections/notes.txt", "notes");
    put(root, "collections/broken.json", "{ not json");
    put(root, "collections/future.json", JSON.stringify({ formatVersion: 99 }));
    put(root, "collections/keep/nested.json", managed("nested"));
    put(root, "settings.json", JSON.stringify({ formatVersion: 1, settings: {} }));

    const files = new Map([
      ["collections/books.json", managed("books")],
      ["settings.json", '{"formatVersion":1,"settings":{"siteTitle":"Shop"}}\n'],
    ]);
    const report = await writeConfigFolder(root, files);
    expect(report).toEqual({
      written: ["collections/books.json", "settings.json"],
      removed: ["collections/old.json"],
      kept: [
        "README.md",
        "collections/broken.json",
        "collections/future.json",
        "collections/keep/nested.json",
        "collections/notes.txt",
      ],
    });
    expect(readFileSync(join(root, "settings.json"), "utf8")).toContain("Shop");
    expect(existsSync(join(root, "collections/old.json"))).toBe(false);
    expect(readFileSync(join(root, "README.md"), "utf8")).toBe("How we manage config\n");
    // No temporary folders are left next to it.
    expect(readdirSync(dirname(root))).toEqual(["config"]);

    const read = await readConfigFolder(root);
    expect([...read.files.keys()]).toEqual([
      "collections/books.json",
      "collections/broken.json",
      "collections/future.json",
      "settings.json",
    ]);
    expect(read.ignored).toEqual([
      "README.md",
      "collections/keep/nested.json",
      "collections/notes.txt",
    ]);
    expect(await slugsInConfigFolder(root)).toEqual([
      { kind: "collection", slug: "books", path: "collections/books.json" },
      { kind: "collection", slug: "broken", path: "collections/broken.json" },
      { kind: "collection", slug: "future", path: "collections/future.json" },
    ]);
  });

  it("leaves the folder as it was when writing fails", async () => {
    const root = join(testFolder(), "config");
    put(root, "settings.json", JSON.stringify({ formatVersion: 1, settings: {} }));
    const before = readFileSync(join(root, "settings.json"), "utf8");
    // A file and a folder with the same name cannot both be written.
    const files = new Map([
      ["settings.json", "{}\n"],
      ["settings.json/x.json", "{}\n"],
    ]);
    await expect(writeConfigFolder(root, files)).rejects.toThrow();
    expect(readFileSync(join(root, "settings.json"), "utf8")).toBe(before);
    expect(readdirSync(dirname(root))).toEqual(["config"]);
  });

  it("creates the folder on the first export and refuses to import a missing one", async () => {
    const root = join(testFolder(), "nested", "config");
    await writeConfigFolder(root, new Map([["settings.json", "{}\n"]]));
    expect(existsSync(join(root, "settings.json"))).toBe(true);
    await expect(readConfigFolder(join(root, "nope"))).rejects.toThrow(/does not exist/);
    expect(await slugsInConfigFolder(join(root, "nope"))).toEqual([]);
  });
});
