import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type {
  ActivateThemeResponse,
  MenuLocationsResponse,
  MenuResponse,
  MenusResponse,
  UpdateMenuResponse,
} from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { writeTestTheme } from "../public/fixture-theme.ts";
import { bootTestServer, errorOf, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

const system = { actor: SYSTEM_ACTOR };

/** A site whose active theme declares a header and a footer; another declares a sidebar. */
async function site() {
  const folder = testFolder();
  writeTestTheme(join(folder, "dawn"), {
    name: "theme-dawn",
    templates: ["index", "page"],
    menuLocations: { header: "Header", footer: "Footer" },
  });
  writeTestTheme(join(folder, "dusk"), {
    name: "theme-dusk",
    menuLocations: { header: "Top bar", sidebar: "Sidebar" },
  });
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ themes: ["./dawn", "./dusk"] })};\n`,
  );
  const server = await bootTestServer({ CMS_SITE_DIR: folder });
  await server.settings.update({ "theme.active": "theme-dawn" }, system);
  return server;
}

const page = (server: Awaited<ReturnType<typeof site>>, title: string) =>
  server.entries.create("pages", { values: { title }, status: "published" }, system);

describe("/api/menus", () => {
  it("needs menus:manage: editors and admins have it, authors do not", async () => {
    const server = await site();
    const author = await signInAs(server, "author");
    for (const path of ["/api/menus", "/api/menu-locations"]) {
      const res = await author.get(path);
      expect(res.status).toBe(403);
      expect(errorOf(res).details).toEqual({ capability: "menus:manage" });
    }
    const editor = await signInAs(server, "editor");
    expect((await editor.post("/api/menus", { name: "Main" })).status).toBe(201);
    expect((await editor.get<MenusResponse>("/api/menus")).body.menus).toHaveLength(1);
  });

  it("saves a menu whole, gives new items ids, and refuses a stale version", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const about = await page(server, "About");
    const created = await admin.post<MenuResponse>("/api/menus", { name: "Main" });
    expect(created.body).toMatchObject({ name: "Main", version: 1, items: [], locations: [] });
    const one = `/api/menus/${created.body.id}`;

    const saved = await admin.put<UpdateMenuResponse>(one, {
      name: "Main",
      expectedVersion: 1,
      items: [
        { key: "about", target: { kind: "entry", entryId: about.id } },
        { key: "shop", parent: "about", label: "Shop", target: { kind: "url", url: "/shop" } },
      ],
    });
    expect(saved.status).toBe(200);
    const { menu, keys } = saved.body;
    expect(menu.version).toBe(2);
    expect(menu.items).toEqual([
      {
        id: keys["about"],
        parent: null,
        label: "",
        target: { kind: "entry", entryId: about.id },
        title: "About",
        url: "/about",
        hidden: null,
      },
      {
        id: keys["shop"],
        parent: keys["about"],
        label: "Shop",
        target: { kind: "url", url: "/shop" },
        title: null,
        url: "/shop",
        hidden: null,
      },
    ]);
    expect((await admin.get<MenuResponse>(one)).body).toEqual(menu);

    const stale = await admin.put(one, { name: "Main", expectedVersion: 1, items: [] });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).details).toEqual({ reason: "stale_version", currentVersion: 2 });
  });

  it("refuses a javascript: URL, an item of another menu and a parent outside the list, as field errors", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const other = await admin.post<MenuResponse>("/api/menus", {
      name: "Other",
      items: [{ key: "x", label: "X", target: { kind: "url", url: "/x" } }],
    });
    const menu = await admin.post<MenuResponse>("/api/menus", { name: "Main" });
    const one = `/api/menus/${menu.body.id}`;

    const unsafe = await admin.put(one, {
      name: "Main",
      expectedVersion: 1,
      items: [{ key: "j", label: "Go", target: { kind: "url", url: "javascript:alert(1)" } }],
    });
    expect(unsafe.status).toBe(400);
    expect(errorOf(unsafe).issues).toMatchObject([
      { path: ["body", "items", 0, "target", "url"], code: "invalid_link" },
    ]);

    const foreign = await admin.put(one, {
      name: "Main",
      expectedVersion: 1,
      items: [
        { id: other.body.items[0]?.id, label: "X", target: { kind: "url", url: "/x" } },
        { key: "orphan", parent: "nowhere", label: "Y", target: { kind: "url", url: "/y" } },
      ],
    });
    expect(foreign.status).toBe(400);
    expect(errorOf(foreign).issues).toMatchObject([
      { path: ["body", "items", 1, "parent"], code: "not_found" },
    ]);

    const notHere = await admin.put(one, {
      name: "Main",
      expectedVersion: 1,
      items: [{ id: other.body.items[0]?.id, label: "X", target: { kind: "url", url: "/x" } }],
    });
    expect(notHere.status).toBe(400);
    expect(errorOf(notHere).issues).toMatchObject([
      { path: ["body", "items", 0, "id"], code: "not_found" },
    ]);
  });

  it("hides an item while its entry is in the trash, shows it again when restored and published", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const about = await page(server, "About");
    const created = await admin.post<MenuResponse>("/api/menus", {
      name: "Main",
      items: [{ key: "a", target: { kind: "entry", entryId: about.id } }],
    });
    const one = `/api/menus/${created.body.id}`;
    const hidden = async () => (await admin.get<MenuResponse>(one)).body.items[0];

    await server.entries.trash("pages", about.id, system);
    expect(await hidden()).toMatchObject({ hidden: "trashed", url: null, title: "About" });
    const restored = await server.entries.restore("pages", about.id, system);
    expect(await hidden()).toMatchObject({ hidden: "unpublished", url: null });
    await server.entries.update(
      "pages",
      about.id,
      { status: "published", expectedVersion: restored.version },
      system,
    );
    expect(await hidden()).toMatchObject({ hidden: null, url: "/about" });
  });

  it("asks to confirm deleting an entry or a term in a menu, naming the menu", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const about = await page(server, "About");
    const { body: news } = await admin.post<{ id: string }>("/api/taxonomies/tags/terms", {
      name: "News",
    });
    const menu = await admin.post<MenuResponse>("/api/menus", {
      name: "Main",
      items: [
        { key: "a", target: { kind: "entry", entryId: about.id } },
        { key: "t", target: { kind: "term", termId: news.id } },
      ],
    });
    const inMenu = [{ menuId: menu.body.id, name: "Main", items: 1 }];

    await server.entries.trash("pages", about.id, system);
    const entry = `/api/collections/pages/entries/${about.id}`;
    const refused = await admin.delete(entry);
    expect(refused.status).toBe(409);
    expect(errorOf(refused)).toMatchObject({
      code: "migration_needs_confirmation",
      details: { reading: [], menus: inMenu },
    });
    expect((await admin.delete(`${entry}?confirm=true`)).status).toBe(204);

    const term = `/api/taxonomies/tags/terms/${news.id}`;
    const usage = await admin.get(`${term}/usage`);
    expect(usage.body).toMatchObject({ menus: inMenu });
    expect((await admin.delete(term)).status).toBe(409);
    expect((await admin.delete(`${term}?confirm=true`)).status).toBe(204);
    expect((await admin.get<MenuResponse>(`/api/menus/${menu.body.id}`)).body.items).toEqual([]);
  });

  it("assigns menus to the active theme's locations, and asks to confirm deleting one in use", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const main = await admin.post<MenuResponse>("/api/menus", { name: "Main" });

    const before = await admin.get<MenuLocationsResponse>("/api/menu-locations");
    expect(before.body).toEqual({
      declared: [
        { name: "header", label: "Header", translations: {} },
        { name: "footer", label: "Footer", translations: {} },
      ],
      assignments: [],
    });
    const assigned = await admin.put<MenuLocationsResponse>("/api/menu-locations", {
      assignments: { header: main.body.id, retired: main.body.id },
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.assignments).toEqual([
      { location: "header", menuId: main.body.id },
      { location: "retired", menuId: main.body.id },
    ]);
    const missing = await admin.put("/api/menu-locations", {
      assignments: { footer: "0190a3c4-0000-7000-8000-000000000001" },
    });
    expect(missing.status).toBe(400);
    expect(errorOf(missing).issues).toMatchObject([
      { path: ["body", "assignments", "footer"], code: "not_found" },
    ]);
    expect(
      (await admin.put("/api/menu-locations", { assignments: { "Not a name": null } })).status,
    ).toBe(400);

    // The site renders it, and a location the theme does not declare is kept.
    expect(await server.menus.forLocation("header")).toMatchObject({ name: "Main" });

    const one = `/api/menus/${main.body.id}`;
    const refused = await admin.delete(one);
    expect(refused.status).toBe(409);
    expect(errorOf(refused)).toMatchObject({
      code: "conflict",
      details: { locations: ["header", "retired"] },
    });
    expect((await admin.delete(`${one}?confirm=true`)).status).toBe(204);
    expect(
      (await admin.get<MenuLocationsResponse>("/api/menu-locations")).body.assignments,
    ).toEqual([]);
  });

  it("names, before activating a theme, the locations it leaves without a menu", async () => {
    const server = await site();
    const admin = await signInAdmin(server);
    const main = await admin.post<MenuResponse>("/api/menus", { name: "Main" });
    await admin.put("/api/menu-locations", { assignments: { header: main.body.id } });
    const preview = await admin.post<ActivateThemeResponse>("/api/appearance/themes/activate", {
      theme: "theme-dusk",
    });
    expect(preview.body).toMatchObject({
      status: "preview",
      unassignedLocations: [{ name: "sidebar", label: "Sidebar" }],
    });
  });
});
