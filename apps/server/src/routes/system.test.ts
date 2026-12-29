import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { createTestDatabaseUrl } from "@coreleaf/db/testing";
import { BASE_THEME } from "@coreleaf/schema";
import type { SystemStatusResponse } from "@coreleaf/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BREAKING_TITLE, writeTestTheme } from "../public/fixture-theme.ts";
import { bootTestServer, errorOf, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

const disposals: (() => Promise<void>)[] = [];

/** What a theme.json with an entry gets (ADR 0058). */
const ENTRY_REFUSED =
  "A theme has no entry: its templates are Liquid files (ADR 0058); a theme written in code is not supported";
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

/** A site with a usable theme, active, and one refused for its manifest: a theme in code. */
async function site(databaseUrl?: string) {
  const folder = testFolder();
  writeTestTheme(join(folder, "good"), { name: "theme-good", templates: ["index", "single"] });
  writeTestTheme(join(folder, "bad"), { name: "theme-bad", manifest: { entry: "./missing.js" } });
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ themes: ["./good", "./bad"], settings: { "theme.active": "theme-good" } })};\n`,
  );
  const server = await bootTestServer({
    CMS_SITE_DIR: folder,
    ...(databaseUrl !== undefined && { CMS_DATABASE_URL: databaseUrl }),
  });
  return { server, folder };
}

describe("GET /api/system/status", () => {
  it("needs settings:manage", async () => {
    const { server } = await site();
    const editor = await signInAs(server, "editor");
    const res = await editor.get("/api/system/status");
    expect(res.status).toBe(403);
    expect(errorOf(res).details).toEqual({ capability: "settings:manage" });
  });

  it("shows the themes, the site notices, since when, and what a restart would load", async () => {
    const before = new Date();
    const { server, folder } = await site();
    const admin = await signInAdmin(server);
    const { body } = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(new Date(body.since).getTime()).toBeLessThanOrEqual(Date.now());
    expect(new Date(body.since).getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(body.theme).toMatchObject({
      requested: "theme-good",
      active: { name: "theme-good", version: "1.0.0", base: false },
      restartRequired: false,
    });
    expect(body.theme.available.map((theme) => [theme.name, theme.base, theme.problem])).toEqual([
      [BASE_THEME, true, null],
      ["theme-good", false, null],
      ["theme-bad", false, { field: "theme.json entry", message: ENTRY_REFUSED }],
    ]);
    expect(body.notices).toEqual([
      {
        code: "theme_refused",
        subject: "theme:./bad",
        message: `The theme ./bad cannot be used: theme.json entry: ${ENTRY_REFUSED}`,
      },
    ]);
    expect(body.unknownTypes).toEqual([]);
    expect(body.renderErrors).toEqual([]);

    // A theme is files (ADR 0058): a new version on disk never needs a restart.
    writeTestTheme(join(folder, "good"), {
      name: "theme-good",
      version: "1.1.0",
      templates: ["index", "single"],
    });
    const later = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(later.body.theme.restartRequired).toBe(false);
  });

  it("lists the templates that failed, with the limit they went past, and the unknown types", async () => {
    const { server } = await site();
    await server.entries.create(
      "posts",
      { values: { title: BREAKING_TITLE }, slug: "broken", status: "published" },
      { actor: SYSTEM_ACTOR },
    );
    expect((await server.app.request("/broken")).status).toBe(500);
    server.unknownTypes.forPath("/hello")("node", "gallery");
    server.unknownTypes.forPath("/other")("node", "gallery");
    const admin = await signInAdmin(server);
    const { body } = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(body.renderErrors).toHaveLength(1);
    const [error] = body.renderErrors;
    expect(error).toMatchObject({ path: "/broken", template: "single" });
    expect([...(error?.message ?? "")].length).toBeLessThanOrEqual(300);
    expect(error?.message).toMatch(
      /^The template "templates\/single" went past the theme's (memoryLimit|renderLimit)/,
    );
    expect(body.unknownTypes).toEqual([
      { kind: "node", type: "gallery", count: 2, lastPath: "/other" },
    ]);
  });

  it("loses what it keeps in memory on a restart, and keeps the site notices", async () => {
    const database = await createTestDatabaseUrl("sqlite", testFolder());
    disposals.push(database.dispose);
    const first = await site(database.url);
    first.server.unknownTypes.forPath("/hello")("mark", "spoiler");
    const second = await site(database.url);
    const admin = await signInAdmin(second.server);
    const { body } = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(body.unknownTypes).toEqual([]);
    expect(body.renderErrors).toEqual([]);
    expect(body.notices.map((notice) => notice.code)).toEqual(["theme_refused"]);
  });
});

describe("POST /api/system/cache/clear", () => {
  it("empties the page cache for settings:manage only, from the site's origin, and logs who did it", async () => {
    const folder = testFolder();
    writeTestTheme(join(folder, "good"), { name: "theme-good", templates: ["index", "page"] });
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ themes: ["./good"], settings: { "theme.active": "theme-good" } })};\n`,
    );
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await bootTestServer({ CMS_SITE_DIR: folder }, { logger });
    await server.entries.create(
      "pages",
      { values: { title: "About" }, status: "published" },
      { actor: SYSTEM_ACTOR },
    );
    await server.app.request("/about");
    await server.app.request("/about");

    const admin = await signInAdmin(server);
    const status = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(status.body.pageCache).toMatchObject({
      enabled: true,
      entries: 1,
      maxBytes: 64 * 1024 * 1024,
      hits: 1,
      misses: 1,
    });
    expect(status.body.pageCache?.bytes).toBeGreaterThan(0);

    const editor = await signInAs(server, "editor");
    expect((await editor.request("POST", "/api/system/cache/clear")).status).toBe(403);
    expect(await admin.withoutOrigin("POST", "/api/system/cache/clear", undefined)).toBe(403);
    expect(server.pageCache.stats().entries).toBe(1);

    const res = await admin.request("POST", "/api/system/cache/clear");
    expect(res).toMatchObject({ status: 200, body: { cleared: 1 } });
    expect(server.pageCache.stats()).toMatchObject({ entries: 0, bytes: 0 });
    expect(logger.info).toHaveBeenCalledWith(
      `The page cache was emptied by user ${admin.userId}: 1 page dropped`,
    );
  });
});
