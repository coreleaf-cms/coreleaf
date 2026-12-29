import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CONTENT_LOAD_SETTING } from "@coreleaf/core";
import { readSetting, recordLoadStep, sessionOf, writeSetting } from "@coreleaf/db";
import type {
  InstallBody,
  InstallStatusResponse,
  MeResponse,
  SampleContentResponse,
} from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "./boot.ts";
import { writeTestTheme } from "./public/fixture-theme.ts";
import { packFile } from "./sample-content.ts";
import { anonymous, bootTestServer, Client, errorOf, testFolder } from "./test-helpers.ts";

const CONFIG = `export default {
  collections: [
    {
      slug: "notes",
      labels: { singular: "Note", plural: "Notes" },
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "cover", label: "Cover", type: "media" },
      ],
    },
  ],
};
`;

const packOf = (title: string, collection = "notes") => ({
  version: 1,
  locale: title === "Hola" ? "es" : "en",
  media: [{ file: "media/red.png", alt: "Red" }],
  entries: [
    {
      collection,
      slug: "hello",
      status: "published",
      fields: { title, cover: { file: "media/red.png" } },
    },
  ],
});

/** A valid 1×1 PNG, without metadata. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** A site's folder with a config and a content pack in English and Spanish. */
function siteWithPack(): string {
  const site = testFolder();
  writeFileSync(join(site, "cms.config.ts"), CONFIG);
  mkdirSync(join(site, "content", "media"), { recursive: true });
  writeFileSync(join(site, "content", "content.en.json"), JSON.stringify(packOf("Hello")));
  writeFileSync(join(site, "content", "content.es.json"), JSON.stringify(packOf("Hola")));
  writeFileSync(join(site, "content", "media", "red.png"), PNG);
  return site;
}

async function freshSite(site: string, env: Record<string, string> = {}) {
  const warn = vi.fn();
  const info = vi.fn();
  const server = await bootTestServer(
    { CMS_SITE_DIR: site, CMS_ADMIN_EMAIL: "", CMS_ADMIN_PASSWORD: "", ...env },
    { logger: { info, warn, error: vi.fn() } },
  );
  const logged = warn.mock.calls.map(([message]) => String(message)).join("\n");
  const token = /\/admin\/install#token=([\w-]+)/.exec(logged)?.[1];
  if (token === undefined) throw new Error(`No setup token in the log: ${logged}`);
  return { server, token, warn, info };
}

const install = (token: string, extra: Partial<InstallBody> = {}): InstallBody => ({
  token,
  siteName: "Notes",
  locale: "en",
  admin: { name: "Ana", email: "ana@example.com", password: "correct horse battery" },
  sampleContent: true,
  ...extra,
});

async function signedIn(server: Server, body: InstallBody) {
  const res = await anonymous(server).post<MeResponse>("/api/install", body);
  expect(res.status).toBe(201);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { admin: new Client(server, cookie), me: res.body };
}

/** The sample content's state, once its load is over. */
async function settled(admin: Client): Promise<SampleContentResponse> {
  for (let i = 0; i < 200; i += 1) {
    const { body } = await admin.get<SampleContentResponse>("/api/system/sample-content");
    if (body.status !== "loading") return body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The sample content is still loading");
}

describe("the sample content", () => {
  it("picks the file of the default language, or English", () => {
    const folder = testFolder();
    expect(packFile(folder, "es")).toBeNull();
    writeFileSync(join(folder, "content.en.json"), "{}");
    expect(packFile(folder, "es")).toBe(join(folder, "content.en.json"));
    writeFileSync(join(folder, "content.es.json"), "{}");
    expect(packFile(folder, "es")).toBe(join(folder, "content.es.json"));
  });

  it("offers its box in the installer, checked only under cms dev", async () => {
    const site = siteWithPack();
    const { server } = await freshSite(site);
    expect(
      (await anonymous(server).get<InstallStatusResponse>("/api/install")).body.sampleContent,
    ).toEqual({ available: true, checked: false });
    const dev = await freshSite(siteWithPack(), { CMS_DEV: "1" });
    expect(
      (await anonymous(dev.server).get<InstallStatusResponse>("/api/install")).body.sampleContent,
    ).toEqual({ available: true, checked: true });
    const plain = await freshSite(testFolder());
    expect(
      (await anonymous(plain.server).get<InstallStatusResponse>("/api/install")).body.sampleContent,
    ).toEqual({ available: false, checked: false });
  });

  it("loads after the installer answers, in the site's language, as the new admin", async () => {
    const { server, token } = await freshSite(siteWithPack());
    const { admin, me } = await signedIn(server, install(token, { locale: "es" }));
    expect(await settled(admin)).toMatchObject({
      available: true,
      status: "loaded",
      error: null,
      empty: false,
    });
    const { items } = await server.entries.list("notes", {}, { actor: { type: "system" } });
    expect(items.map((e) => [e.slug, e.values["title"], e.status, e.author])).toEqual([
      ["hello", "Hola", "published", me.id],
    ]);
    expect(
      (await server.media.list({}, { actor: { type: "system" } })).items.map((m) => m.alt),
    ).toEqual(["Red"]);
    // Never twice.
    const retry = await admin.post("/api/system/sample-content/retry", {});
    expect(retry.status).toBe(409);
  });

  it("loads nothing when the box is not checked", async () => {
    const { server, token } = await freshSite(siteWithPack());
    const { admin } = await signedIn(server, install(token, { sampleContent: false }));
    expect(await settled(admin)).toMatchObject({ status: "none", empty: true });
  });

  it("says why it failed, retries once the pack is fixed, and discards a notice", async () => {
    const site = siteWithPack();
    writeFileSync(join(site, "content", "content.en.json"), JSON.stringify(packOf("Hi", "events")));
    const { server, token } = await freshSite(site);
    const { admin } = await signedIn(server, install(token));
    const failed = await settled(admin);
    expect(failed).toMatchObject({
      status: "failed",
      error: "The content pack does not fit the site",
      empty: true,
    });
    expect(failed.problems.map((p) => p.path)).toEqual([["entries", 0, "collection"]]);

    writeFileSync(join(site, "content", "content.en.json"), JSON.stringify(packOf("Hi")));
    const retried = await admin.post<SampleContentResponse>("/api/system/sample-content/retry", {});
    expect(retried.status).toBe(200);
    expect(await settled(admin)).toMatchObject({ status: "loaded" });
    // Discard only clears a failed load's notice.
    const discarded = await admin.post<SampleContentResponse>(
      "/api/system/sample-content/discard",
      {},
    );
    expect(discarded.body.status).toBe("loaded");
  });

  it("refuses a retry once a person made something, and discards the notice", async () => {
    const site = siteWithPack();
    writeFileSync(join(site, "content", "content.en.json"), JSON.stringify(packOf("Hi", "events")));
    const { server, token } = await freshSite(site);
    const { admin } = await signedIn(server, install(token));
    await settled(admin);
    await server.entries.create(
      "notes",
      { values: { title: "Mine" } },
      { actor: { type: "system" } },
    );
    const retry = await admin.post("/api/system/sample-content/retry", {});
    expect(retry.status).toBe(409);
    expect(errorOf(retry).message).toMatch(/not empty/);
    const discarded = await admin.post<SampleContentResponse>(
      "/api/system/sample-content/discard",
      {},
    );
    expect(discarded.body).toMatchObject({ status: "discarded", empty: false });
  });

  it("undoes a load cut short at the next start, before answering", async () => {
    const site = siteWithPack();
    const { server, token } = await freshSite(site);
    await signedIn(server, install(token, { sampleContent: false }));
    // What a load that died leaves: its state, its log, and an entry.
    const system = { actor: { type: "system" } } as const;
    await recordLoadStep(sessionOf(server.database), { kind: "entry", key: "notes/hello" });
    await server.entries.create("notes", { slug: "hello", values: { title: "Hello" } }, system);
    await writeSetting(sessionOf(server.database), CONTENT_LOAD_SETTING, {
      status: "loading",
      locale: "en",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    });
    const restarted = await bootTestServer({
      CMS_SITE_DIR: site,
      CMS_ADMIN_EMAIL: "",
      CMS_ADMIN_PASSWORD: "",
    });
    expect((await restarted.entries.list("notes", {}, system)).total).toBe(0);
    const state = await readSetting(sessionOf(restarted.database), CONTENT_LOAD_SETTING);
    expect(state).toMatchObject({
      status: "failed",
      error: "The server stopped while loading the sample content",
      undoError: null,
    });
  });

  it("sets the menus and settings of the theme defaultTheme makes active (ADR 0064)", async () => {
    const site = siteWithPack();
    writeTestTheme(join(site, "themes", "journal"), {
      name: "journal",
      menuLocations: { header: "Header" },
      manifest: { settings: [{ name: "footer_note", label: "Footer note", type: "text" }] },
    });
    writeFileSync(
      join(site, "cms.config.ts"),
      CONFIG.replace(
        "export default {",
        'export default {\n  themes: ["./themes/journal"],\n  defaultTheme: "journal",',
      ),
    );
    writeFileSync(
      join(site, "content", "content.en.json"),
      JSON.stringify({
        ...packOf("Hello"),
        menus: [
          {
            location: "header",
            name: "Main",
            items: [{ entry: { collection: "notes", slug: "hello" } }],
          },
        ],
        settings: { "theme.settings.journal.footer_note": "Notes from the field" },
      }),
    );
    const { server, token } = await freshSite(site);
    const { admin } = await signedIn(server, install(token));
    expect(await settled(admin)).toMatchObject({ status: "loaded" });
    expect(server.themes.active()?.name).toBe("journal");
    expect(await server.settings.value("theme.settings.journal.footer_note")).toBe(
      "Notes from the field",
    );
    expect((await server.menus.forLocation("header"))?.items).toEqual([
      expect.objectContaining({ label: "Hello" }),
    ]);
  });

  it("loads the guide's pack, fixtures/content-pack, into a site with the bundled content types", async () => {
    const site = testFolder();
    cpSync(resolve(import.meta.dirname, "../../../fixtures/content-pack"), join(site, "content"), {
      recursive: true,
    });
    const { server, token } = await freshSite(site);
    const { admin } = await signedIn(server, install(token));
    expect(await settled(admin)).toMatchObject({ status: "loaded", problems: [] });
    expect(await server.settings.value("site.tagline")).toBe("Notes from the harbor");
    expect((await server.menus.forLocation("header"))?.items.map((item) => item.label)).toEqual([
      "News",
      "About",
    ]);
    // The link to the page became its address.
    const post = await (await server.app.request("/hello")).text();
    expect(post).toContain('href="/about"');
    expect(post).not.toContain("entry:");
  });

  it("is only for whoever manages settings", async () => {
    const { server } = await freshSite(siteWithPack());
    expect((await anonymous(server).get("/api/system/sample-content")).status).toBe(401);
  });
});
