import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateEncryptionKey, type SettingDefinition } from "@coreleaf/core";
import { routeOfEntry, sessionOf } from "@coreleaf/db";
import type { SettingsResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { bootTestServer, errorOf, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

const smtp: SettingDefinition = {
  key: "smtp.password",
  schema: z.never(),
  secret: { required: false, env: "SMTP_PASSWORD" },
};

/** The permalink of posts: a setting of the bundled posts plugin (ADR 0047). */
const PERMALINK = "plugin.@coreleaf/plugin-posts.permalink";

const settingOf = (body: SettingsResponse, key: string) =>
  body.settings.find((setting) => setting.key === key);

describe("settings routes", () => {
  it("list the settings with their values, and change some of them", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const listed = await admin.get<SettingsResponse>("/api/settings");
    expect(listed.status).toBe(200);
    expect(listed.body.encryption).toEqual({ available: false });
    expect(settingOf(listed.body, "posts.permalink")).toBeUndefined();
    expect(settingOf(listed.body, PERMALINK)).toEqual({
      key: PERMALINK,
      locked: false,
      value: "/:slug",
      secret: null,
    });

    const changed = await admin.put<SettingsResponse>("/api/settings", {
      values: { siteName: "Shop", "media.pdfDisposition": "inline" },
    });
    expect(changed.status).toBe(200);
    expect(settingOf(changed.body, "siteName")?.value).toBe("Shop");
    expect(settingOf(changed.body, "media.pdfDisposition")?.value).toBe("inline");
  });

  it("locate the problems of each setting in the body", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const res = await admin.put("/api/settings", {
      values: { "media.maxBytes": 0, nope: 1 },
    });
    expect(res.status).toBe(400);
    expect(errorOf(res).issues?.map((issue) => issue.path)).toEqual([
      ["body", "values", "media.maxBytes"],
      ["body", "values", "nope"],
    ]);
  });

  it("refuse settings locked by cms.config.ts", async () => {
    const folder = testFolder();
    const file = join(folder, "cms.config.ts");
    writeFileSync(file, 'export default { settings: { siteName: "Locked" } };\n');
    const server = await bootTestServer({ CMS_CONFIG_FILE: file });
    const admin = await signInAdmin(server);
    const listed = await admin.get<SettingsResponse>("/api/settings");
    expect(settingOf(listed.body, "siteName")).toMatchObject({ locked: true, value: "Locked" });
    const res = await admin.put("/api/settings", { values: { siteName: "Other" } });
    expect(res.status).toBe(400);
    expect(errorOf(res).issues).toEqual([
      {
        path: ["body", "values", "siteName"],
        message: expect.stringMatching(/cms\.config\.ts/),
        code: "setting_locked",
      },
    ]);
  });

  it("take a secret by value only with a key, and never return it", async () => {
    const without = await signInAdmin(await bootTestServer({}, { settings: [smtp] }));
    const refused = await without.put("/api/settings", {
      values: { "smtp.password": "hunter2" },
    });
    expect(refused.status).toBe(400);
    expect(errorOf(refused).issues).toEqual([
      {
        path: ["body", "values", "smtp.password"],
        message: expect.stringMatching(/no encryption key/),
        code: "no_encryption_key",
      },
    ]);

    const server = await bootTestServer(
      { CMS_ENCRYPTION_KEY: generateEncryptionKey() },
      { settings: [smtp] },
    );
    const admin = await signInAdmin(server);
    const stored = await admin.put<SettingsResponse>("/api/settings", {
      values: { "smtp.password": "hunter2" },
    });
    expect(stored.status).toBe(200);
    expect(stored.body.encryption).toEqual({ available: true });
    expect(settingOf(stored.body, "smtp.password")).toMatchObject({
      value: null,
      secret: { source: "encrypted", available: true, error: null },
    });
    const listed = await admin.get<SettingsResponse>("/api/settings");
    expect(JSON.stringify(listed.body)).not.toContain("hunter2");
    await expect(server.settings.secret("smtp.password")).resolves.toBe("hunter2");
  });

  it("need confirmation when the permalink moves published posts", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const created = await admin.post<{ id: string }>("/api/collections/posts/entries", {
      values: { title: "Hello" },
      status: "published",
    });
    expect(created.status).toBe(201);
    const path = async () =>
      (await routeOfEntry(sessionOf(server.database), created.body.id))?.path;

    const res = await admin.put("/api/settings", { values: { [PERMALINK]: "/blog/:slug" } });
    expect(res.status).toBe(409);
    expect(errorOf(res)).toMatchObject({
      code: "migration_needs_confirmation",
      details: { routes: { changed: 1 } },
    });
    expect(await path()).toBe("/hello");

    const confirmed = await admin.put<SettingsResponse>("/api/settings", {
      values: { [PERMALINK]: "/blog/:slug" },
      confirm: true,
    });
    expect(confirmed.status).toBe(200);
    expect(settingOf(confirmed.body, PERMALINK)?.value).toBe("/blog/:slug");
    expect(await path()).toBe("/blog/hello");
  });

  it("ask once for every change of content: the language and the permalink together", async () => {
    const server = await bootTestServer();
    const admin = await signInAdmin(server);
    const created = await admin.post<{ id: string }>("/api/collections/posts/entries", {
      values: { title: "Hello" },
      status: "published",
    });
    const values = {
      defaultLocale: "es-MX",
      enabledLocales: ["es-MX"],
      [PERMALINK]: "/blog/:slug",
    };
    const res = await admin.put("/api/settings", { values });
    expect(errorOf(res)).toMatchObject({
      code: "migration_needs_confirmation",
      details: {
        routes: { changed: 1 },
        locale: { from: "en", to: "es-MX", entries: 1, singletons: 0 },
      },
    });
    const confirmed = await admin.put<SettingsResponse>("/api/settings", { values, confirm: true });
    expect(confirmed.status).toBe(200);
    const route = await routeOfEntry(sessionOf(server.database), created.body.id);
    expect(route).toMatchObject({ locale: "es-MX", path: "/blog/hello" });
    expect((await admin.get<{ locale: string }>("/api/site")).body.locale).toBe("es-MX");
  });

  it("need settings:manage", async () => {
    const server = await bootTestServer();
    const editor = await signInAs(server, "editor");
    expect((await editor.get("/api/settings")).status).toBe(403);
    expect((await editor.put("/api/settings", { values: { siteName: "X" } })).status).toBe(403);
  });
});
