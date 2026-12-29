import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CapabilityRegistry, createCapabilityRegistry, SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf, writeSetting } from "@coreleaf/db";
import { BASE_THEME } from "@coreleaf/schema";
import type {
  ActivateThemeResponse,
  AppearanceSettingsResponse,
  AppearanceThemesResponse,
  AppearanceTokensResponse,
  SettingsResponse,
  UpdateAppearanceSettingsResponse,
  UpdateTokensResponse,
} from "@coreleaf/sdk";
import { describe, expect, it, vi } from "vitest";
import { writeTestTheme } from "../public/fixture-theme.ts";
import { bootTestServer, errorOf, signInAdmin, signInAs, testFolder } from "../test-helpers.ts";

/** Editors get `theme:manage` here: no built-in role has it without `settings:manage`. */
function editorsManageThemes(): CapabilityRegistry {
  const real = createCapabilityRegistry();
  const extra = (actor: Parameters<CapabilityRegistry["can"]>[0], capability: string) =>
    capability === "theme:manage" && actor.type === "user" && actor.role === "editor";
  const registry: CapabilityRegistry = {
    ...real,
    capabilitiesOf: (role) =>
      role === "editor"
        ? [...real.capabilitiesOf(role), "theme:manage"]
        : real.capabilitiesOf(role),
    can: (actor, capability) => extra(actor, capability) || real.can(actor, capability),
    require: (actor, capability, action) => {
      if (!extra(actor, capability)) real.require(actor, capability, action);
    },
  };
  return registry;
}

const TOKENS = {
  colors: { primary: "#112233", accent: "#445566" },
  spacing: { gap: "1rem" },
  typography: {},
};

/** The same site with `theme.active` set in cms.config.ts: locked. */
async function lockedSite() {
  const folder = testFolder();
  writeTestTheme(join(folder, "dawn"), { name: "theme-dawn", templates: ["index", "page"] });
  writeTestTheme(join(folder, "dusk"), { name: "theme-dusk", templates: ["index", "page"] });
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({
      themes: ["./dawn", "./dusk"],
      settings: { "theme.active": "theme-dawn" },
    })};\n`,
  );
  return bootTestServer({ CMS_SITE_DIR: folder });
}

/**
 * A site with theme-dawn active (tokens, a named template for pages),
 * theme-dusk (none), theme-broken (whose module throws when imported, which
 * discovery cannot see) and a refused one.
 */
async function unlockedSite(capabilities?: CapabilityRegistry) {
  const folder = testFolder();
  writeTestTheme(join(folder, "dawn"), {
    name: "theme-dawn",
    templates: ["index", "page"],
    namedTemplates: { pages: ["wide"] },
    manifest: {
      tokens: TOKENS,
      // Labels for the admin, with translations it picks by its language (ADR 0026).
      tokenLabels: { colors: { primary: { label: "Primary", translations: { es: "Principal" } } } },
      namedTemplates: {
        pages: { wide: { label: "Wide layout", translations: { "es-mx": "Diseño amplio" } } },
      },
    },
  });
  writeTestTheme(join(folder, "dusk"), { name: "theme-dusk", templates: ["index", "page"] });
  writeTestTheme(join(folder, "broken"), {
    name: "theme-broken",
    broken: true,
  });
  writeTestTheme(join(folder, "bad"), { name: "theme-bad", manifest: { entry: "./missing.js" } });
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ themes: ["./dawn", "./dusk", "./broken", "./bad"] })};\n`,
  );
  const info = vi.fn<(message: string) => void>();
  const server = await bootTestServer(
    { CMS_SITE_DIR: folder },
    {
      logger: { info, warn: vi.fn(), error: vi.fn() },
      ...(capabilities !== undefined && { capabilities }),
    },
  );
  await server.settings.update({ "theme.active": "theme-dawn" }, { actor: SYSTEM_ACTOR });
  info.mockClear();
  return { server, info };
}

const ACTIVATE = "/api/appearance/themes/activate";

describe("Settings → Appearance", () => {
  it("needs theme:manage", async () => {
    const { server } = await unlockedSite();
    const editor = await signInAs(server, "editor");
    for (const path of [
      "/api/appearance/themes",
      "/api/appearance/tokens",
      "/api/appearance/settings",
    ]) {
      const res = await editor.get(path);
      expect(res.status).toBe(403);
      expect(errorOf(res).details).toEqual({ capability: "theme:manage" });
    }
  });

  it("lists the themes with their named templates, and what stops the others", async () => {
    const { server } = await unlockedSite();
    const admin = await signInAdmin(server);
    const { body } = await admin.get<AppearanceThemesResponse>("/api/appearance/themes");
    expect(body).toMatchObject({ requested: "theme-dawn", locked: false, restartRequired: false });
    expect(
      body.themes.map(({ name, active, base, problem }) => [name, active, base, problem?.field]),
    ).toEqual([
      [BASE_THEME, false, true, undefined],
      ["theme-dawn", true, false, undefined],
      ["theme-dusk", false, false, undefined],
      ["theme-broken", false, false, undefined],
      ["theme-bad", false, false, "theme.json entry"],
    ]);
    expect(body.themes[1]?.namedTemplates).toEqual({
      // As `theme.json` says, the locale in its canonical form: the admin picks one.
      pages: [{ name: "wide", label: "Wide layout", translations: { "es-MX": "Diseño amplio" } }],
    });
  });

  it("says first which entries lose their named template, then activates once confirmed", async () => {
    const { server, info } = await unlockedSite();
    for (const slug of ["a", "b"]) {
      await server.entries.create(
        "pages",
        { values: { title: slug }, slug, template: "wide" },
        { actor: SYSTEM_ACTOR },
      );
    }
    const admin = await signInAdmin(server);
    const preview = await admin.post<ActivateThemeResponse>(ACTIVATE, { theme: "theme-dusk" });
    expect(preview.body).toEqual({
      status: "preview",
      from: "theme-dawn",
      to: "theme-dusk",
      templates: [{ collection: "pages", template: "wide", count: 2 }],
      unassignedLocations: [],
    });
    // Nothing changed yet.
    expect(server.themes.active()?.name).toBe("theme-dawn");
    expect(info).not.toHaveBeenCalled();

    const applied = await admin.post<ActivateThemeResponse>(ACTIVATE, {
      theme: "./dusk",
      confirm: true,
    });
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({ status: "applied", notices: [] });
    expect(server.themes.active()?.name).toBe("theme-dusk");
    expect(await server.settings.value("theme.active")).toBe("theme-dusk");
  });

  it("refuses, without changing anything, a theme that cannot be used", async () => {
    const { server } = await unlockedSite();
    const admin = await signInAdmin(server);
    const refused = await admin.post(ACTIVATE, { theme: "theme-bad", confirm: true });
    expect(refused.status).toBe(400);
    expect(errorOf(refused).issues).toMatchObject([
      { path: ["body", "theme"], code: "theme_unusable" },
    ]);
    expect((await admin.post(ACTIVATE, { theme: "nope" })).status).toBe(400);
    // Discovery cannot tell this one fails: the dry run lists it, the activation refuses it.
    const preview = await admin.post<ActivateThemeResponse>(ACTIVATE, { theme: "theme-broken" });
    expect(preview.body.status).toBe("preview");
    const broken = await admin.post(ACTIVATE, { theme: "theme-broken", confirm: true });
    expect(broken.status).toBe(400);
    expect(errorOf(broken).issues).toMatchObject([
      {
        path: ["body", "theme"],
        code: "theme_unusable",
        message: expect.stringContaining("templates/index.liquid"),
      },
    ]);
    expect(server.themes.active()?.name).toBe("theme-dawn");
    expect(await server.settings.value("theme.active")).toBe("theme-dawn");
  });

  it("refuses to change a theme set in cms.config.ts", async () => {
    const server = await lockedSite();
    const admin = await signInAdmin(server);
    const themes = await admin.get<AppearanceThemesResponse>("/api/appearance/themes");
    expect(themes.body.locked).toBe(true);
    const res = await admin.post(ACTIVATE, { theme: "theme-dusk" });
    expect(res.status).toBe(400);
    expect(errorOf(res).issues).toMatchObject([
      { path: ["body", "theme"], code: "setting_locked" },
    ]);
  });

  it("changes the theme the same way through PUT /api/settings and through Appearance", async () => {
    const results = [];
    for (const path of ["settings", "appearance"] as const) {
      const { server, info } = await unlockedSite();
      const admin = await signInAdmin(server);
      const res =
        path === "settings"
          ? await admin.put<SettingsResponse>("/api/settings", {
              values: { "theme.active": "theme-dusk" },
            })
          : await admin.post<ActivateThemeResponse>(ACTIVATE, {
              theme: "theme-dusk",
              confirm: true,
            });
      expect(res.status).toBe(200);
      const settings = await admin.get<SettingsResponse>("/api/settings");
      results.push({
        notices: (res.body as { notices: string[] }).notices,
        stored: settings.body.settings.find((s) => s.key === "theme.active")?.value,
        active: server.themes.active()?.name,
        log: info.mock.calls
          .map(([message]) => message.replace(/user \S+/, "user <id>"))
          .filter((message) => message.startsWith("Theme changed")),
      });
    }
    expect(results[0]).toEqual({
      notices: [],
      stored: "theme-dusk",
      active: "theme-dusk",
      log: ["Theme changed by user <id> from theme-dawn to theme-dusk"],
    });
    expect(results.at(1)).toEqual(results[0]);
  });

  it("edits the active theme's tokens, and shows those it ignores", async () => {
    const { server } = await unlockedSite();
    const admin = await signInAdmin(server);
    const before = await admin.get<AppearanceTokensResponse>("/api/appearance/tokens");
    expect(before.body).toMatchObject({ theme: "theme-dawn", locked: false, ignored: [] });
    expect(before.body.tokens).toEqual([
      {
        group: "colors",
        name: "primary",
        label: { label: "Primary", translations: { es: "Principal" } },
        default: "#112233",
        override: null,
      },
      { group: "colors", name: "accent", label: null, default: "#445566", override: null },
      { group: "spacing", name: "gap", label: null, default: "1rem", override: null },
    ]);
    const changed = await admin.put<UpdateTokensResponse>("/api/appearance/tokens", {
      overrides: { colors: { primary: "oklch(0.6 0.1 200)" } },
    });
    expect(changed.status).toBe(200);
    expect(changed.body.tokens[0]).toMatchObject({ override: "oklch(0.6 0.1 200)" });
    expect(changed.body.notices).toEqual([]);

    const invalid = await admin.put("/api/appearance/tokens", {
      overrides: { colors: { primary: "red" } },
    });
    expect(invalid.status).toBe(400);
    expect(errorOf(invalid).issues?.[0]?.path).toEqual(["body", "overrides", "colors", "primary"]);

    // An override the theme dropped (stored by an older version) stays, ignored.
    await writeSetting(sessionOf(server.database), "theme.tokens.theme-dawn", {
      colors: { primary: "#000000", gone: "#ffffff" },
    });
    const after = await admin.get<AppearanceTokensResponse>("/api/appearance/tokens");
    expect(after.body.ignored).toEqual(["colors.gone"]);
    expect(after.body.tokens[0]).toMatchObject({ override: "#000000" });
  });

  it("edits the active theme's settings by name: locked, ignored and refused ones apart", async () => {
    const folder = testFolder();
    writeTestTheme(join(folder, "dawn"), {
      name: "theme-dawn",
      templates: ["index", "page"],
      manifest: {
        settings: [
          { name: "footer_text", label: "Footer", type: "text", default: "Hello" },
          {
            name: "layout",
            label: "Layout",
            type: "select",
            options: [
              { value: "wide", label: "Wide" },
              { value: "narrow", label: "Narrow" },
            ],
            default: "wide",
          },
          { name: "booking_url", label: "Booking", type: "url" },
        ],
        settingLabels: { footer_text: { es: "Pie" } },
      },
    });
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({
        themes: ["./dawn"],
        settings: {
          "theme.active": "theme-dawn",
          "theme.settings.theme-dawn.booking_url": "https://example.org/book",
        },
      })};\n`,
    );
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);

    const before = await admin.get<AppearanceSettingsResponse>("/api/appearance/settings");
    expect(before.status).toBe(200);
    expect(before.body.theme).toBe("theme-dawn");
    expect(before.body.settingLabels).toEqual({ footer_text: { es: "Pie" } });
    expect(
      before.body.settings.map(({ setting, value, default: fallback, locked, ignored }) => ({
        name: setting.name,
        value,
        fallback,
        locked,
        ignored,
      })),
    ).toEqual([
      { name: "footer_text", value: "Hello", fallback: "Hello", locked: false, ignored: false },
      { name: "layout", value: "wide", fallback: "wide", locked: false, ignored: false },
      {
        name: "booking_url",
        value: "https://example.org/book",
        fallback: null,
        locked: true,
        ignored: false,
      },
    ]);

    const changed = await admin.put<UpdateAppearanceSettingsResponse>("/api/appearance/settings", {
      values: { footer_text: "Bye", layout: "narrow" },
    });
    expect(changed.status).toBe(200);
    expect(changed.body.settings.map((entry) => entry.value)).toEqual([
      "Bye",
      "narrow",
      "https://example.org/book",
    ]);
    expect(await server.settings.value("theme.settings.theme-dawn.layout")).toBe("narrow");

    const invalid = await admin.put("/api/appearance/settings", { values: { layout: "full" } });
    expect(invalid.status).toBe(400);
    expect(errorOf(invalid).issues?.[0]?.path).toEqual(["body", "values", "layout"]);
    const unknown = await admin.put("/api/appearance/settings", { values: { colour: "red" } });
    expect(unknown.status).toBe(400);
    expect(errorOf(unknown).issues?.[0]?.path).toEqual(["body", "values", "colour"]);
    const locked = await admin.put("/api/appearance/settings", {
      values: { booking_url: "https://example.org/other" },
    });
    expect(locked.status).toBe(400);

    // A value an older version stored, which this one refuses, shows its default.
    await writeSetting(sessionOf(server.database), "theme.settings.theme-dawn.layout", "full");
    const stale = await admin.get<AppearanceSettingsResponse>("/api/appearance/settings");
    expect(stale.body.settings[1]).toMatchObject({ value: "wide", ignored: true });
  });

  it("lets a role with theme:manage and without settings:manage edit the theme and tokens, and nothing else", async () => {
    const { server } = await unlockedSite(editorsManageThemes());
    const editor = await signInAs(server, "editor");
    expect((await editor.get("/api/appearance/tokens")).status).toBe(200);
    const tokens = await editor.put("/api/appearance/tokens", {
      overrides: { colors: { accent: "#abcdef" } },
    });
    expect(tokens.status).toBe(200);
    const activated = await editor.post(ACTIVATE, { theme: "theme-dusk", confirm: true });
    expect(activated.status).toBe(200);
    // The settings stay out of reach, the theme's included by that path.
    expect((await editor.get("/api/settings")).status).toBe(403);
    expect(
      (await editor.put("/api/settings", { values: { "theme.active": "theme-dawn" } })).status,
    ).toBe(403);
    expect((await editor.put("/api/settings", { values: { siteName: "X" } })).status).toBe(403);
    expect(await server.settings.value("siteName")).not.toBe("X");
  });
});
