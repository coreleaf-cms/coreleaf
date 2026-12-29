import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSiteEnv, siteDirOf } from "./site-env.ts";

const site = mkdtempSync(join(tmpdir(), "cms-site-env-"));
afterAll(() => rmSync(site, { recursive: true, force: true }));

describe("the site's .env (ADR 0061)", () => {
  it("adds what the environment does not have; the environment wins", () => {
    writeFileSync(join(site, ".env"), "CMS_BASE_URL=https://example.com\nPORT=4000\n");
    const env: Record<string, string | undefined> = { CMS_SITE_DIR: site, PORT: "3000" };
    expect(loadSiteEnv(env)).toBe(join(site, ".env"));
    expect(env).toEqual({ CMS_SITE_DIR: site, PORT: "3000", CMS_BASE_URL: "https://example.com" });
  });

  it("reads nothing when the site has no .env", () => {
    const empty = mkdtempSync(join(tmpdir(), "cms-site-env-"));
    const env: Record<string, string | undefined> = { CMS_SITE_DIR: empty };
    expect(loadSiteEnv(env)).toBeNull();
    expect(env).toEqual({ CMS_SITE_DIR: empty });
    rmSync(empty, { recursive: true, force: true });
  });

  it("takes the current directory when CMS_SITE_DIR is unset or blank", () => {
    expect(siteDirOf({})).toBe(process.cwd());
    expect(siteDirOf({ CMS_SITE_DIR: " " })).toBe(process.cwd());
  });
});
