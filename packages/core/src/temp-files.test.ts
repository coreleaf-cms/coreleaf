import { mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempFolder, removeStaleTempFiles, STALE_TEMP_FILE_MS } from "./temp-files.ts";

describe("temporary files of uploads", () => {
  let parent: string;
  let folder: string;

  beforeEach(() => {
    parent = mkdtempSync(join(tmpdir(), "cms-temp-"));
    folder = join(parent, "tmp");
  });
  afterEach(() => {
    rmSync(parent, { recursive: true, force: true });
  });

  it("creates the folder as private and gives names no other process uses", async () => {
    const one = createTempFolder(folder);
    const other = createTempFolder(folder);
    const names = [await one.next(), await one.next(), await other.next()];
    expect(new Set(names).size).toBe(3);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    const prefix = (path: string) => path.split("/").pop()?.split("-").slice(0, 2).join("-");
    expect(prefix(names[0] ?? "")).toBe(prefix(names[1] ?? ""));
    expect(prefix(names[0] ?? "")).not.toBe(prefix(names[2] ?? ""));
    expect(prefix(names[0] ?? "")).toMatch(new RegExp(`^${process.pid}-[0-9a-f]{12}$`));
  });

  it("removes only upload files older than an hour", async () => {
    const temp = createTempFolder(folder);
    const now = new Date("2026-12-06T12:00:00Z");
    const stale = await temp.next();
    const fresh = await temp.next();
    const other = join(folder, "keep.txt");
    for (const file of [stale, fresh, other]) writeFileSync(file, "x");
    const old = new Date(now.getTime() - STALE_TEMP_FILE_MS - 1000);
    utimesSync(stale, old, old);
    utimesSync(other, old, old);
    utimesSync(fresh, now, now);

    expect(await removeStaleTempFiles(folder, { now })).toBe(1);
    expect(readdirSync(folder).sort()).toEqual([fresh.split("/").pop(), "keep.txt"].sort());
    expect(await removeStaleTempFiles(join(parent, "missing"))).toBe(0);
  });
});
