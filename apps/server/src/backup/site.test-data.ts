import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { UploadPluginResponse } from "@coreleaf/sdk";
import { expect } from "vitest";
import { createKeyFile } from "../encryption-key.ts";
import { zipOf } from "../test-data/zip.ts";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };

/** An uploaded plugin with a table and a secret its admin writes. */
export function pluginZip(name: string, version: string) {
  return zipOf({
    "package.json": JSON.stringify({ name, version, type: "module" }),
    "plugin.json": JSON.stringify({
      name,
      version,
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Notes", translations: { es: "Notas" } },
      permissions: { tables: true, settings: true },
      tables: { notes: { columns: { id: { type: "uuid", notNull: true } }, primaryKey: ["id"] } },
      secrets: [{ name: "apiKey", label: "API key", env: "NOTES_API_KEY" }],
    }),
    "dist/index.js": "export default {};\n",
  });
}

export const SITE_CONFIG = {
  plugins: { allowUploads: true },
  mail: {
    transport: "smtp",
    host: "smtp.example.com",
    port: 587,
    auth: { user: { $env: "CMS_SMTP_USER" }, pass: { $env: "CMS_SMTP_PASS" } },
    from: { address: "hello@example.com" },
  },
};
export const SITE_ENV = { CMS_SMTP_USER: "user", CMS_SMTP_PASS: "pass" };

/**
 * The environment of a site in `folder`, its site's folder (ADR 0061): its
 * data, `cms.config.ts` and config folder by default, its database and media
 * by paths relative to it.
 */
export function siteEnv(folder: string): Record<string, string> {
  return {
    CMS_SITE_DIR: folder,
    CMS_DATABASE_URL: "sqlite:cms.db",
    CMS_UPLOADS_DIR: "uploads",
  };
}

/**
 * A site with a key file, an uploaded plugin in use and its secret, a setting,
 * a page, a media file, a session, and a cms.config.ts naming two variables.
 */
export async function site() {
  const folder = testFolder();
  const dataDir = join(folder, "data");
  mkdirSync(dataDir, { recursive: true });
  const key = createKeyFile(dataDir);
  writeFileSync(join(folder, "cms.config.ts"), `export default ${JSON.stringify(SITE_CONFIG)};\n`);
  const server = await bootTestServer(siteEnv(folder), { env: SITE_ENV });
  await server.settings.update({ siteName: "Leaf & Co" }, system);
  const page = await server.entries.create(
    "pages",
    { values: { title: "About us" }, status: "published" },
    system,
  );
  const pdf = new TextEncoder().encode("%PDF-1.7\nmenu");
  const media = await server.media.upload(
    { filename: "menu.pdf", mime: "application/pdf", body: pdf },
    system,
  );
  const admin = await signInAdmin(server);
  const stored = await admin.request<UploadPluginResponse>(
    "POST",
    "/api/plugins/upload",
    pluginZip("@acme/notes", "1.0.0"),
    { "content-type": "application/zip" },
  );
  expect(stored.status, JSON.stringify(stored.body)).toBe(201);
  await server.plugins.install("@acme/notes", system);
  await server.plugins.approve("@acme/notes", system);
  expect(await server.plugins.activate("@acme/notes", system)).toMatchObject({
    status: "active",
  });
  await server.settings.update({ "plugin.@acme/notes.apiKey": "s3cret-api-key" }, system);
  return { folder, dataDir, server, key, media, pdf, page, admin };
}
