import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Session, sessionOf } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase } from "@coreleaf/db/testing";
import { BASE_THEME } from "@coreleaf/schema";
import { type ThemeManifest, ThemeManifestSchema } from "@coreleaf/schema/manifests";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { SYSTEM_ACTOR } from "./access.ts";
import { createConfigService } from "./config.ts";
import { ValidationError } from "./errors.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createSettingsRegistry, createSettingsService } from "./settings.ts";
import { readSiteNotices } from "./site-notices.ts";
import { readThemeAssets, ThemeAssetError } from "./theme-assets.ts";
import { type DiscoveredTheme, discoverThemes } from "./theme-discovery.ts";
import { themeQueryNotices } from "./theme-queries.ts";
import { resolveTokens, themeTokenOverridesSchema, themeTokensSettings } from "./theme-tokens.ts";
import { createThemes, loadTheme, ThemeLoadError } from "./themes.ts";

const system = { actor: SYSTEM_ACTOR };
const folders: string[] = [];
const databases: TestDatabase[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  for (const database of databases.splice(0)) await database.dispose();
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "cms-themes-"));
  folders.push(dir);
  return dir;
}

interface ThemeFiles {
  /** `null`: no package.json, theme.json names the theme (ADR 0026). */
  pkg?: Record<string, unknown> | null;
  manifest?: Record<string, unknown>;
  /** Written as given, without JSON. */
  rawManifest?: string;
  /** More files, by path in the package: templates that replace the written ones. */
  extra?: Record<string, string>;
}

/** A Liquid theme package in `dir` (ADR 0058): valid unless told otherwise. */
function writeTheme(dir: string, name: string, files: ThemeFiles = {}): string {
  mkdirSync(join(dir, "dist"), { recursive: true });
  if (files.pkg !== null) {
    const pkg = {
      name,
      version: "1.0.0",
      files: ["dist", "templates", "theme.json"],
      ...files.pkg,
    };
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  }
  const manifest = {
    engines: { cms: ">=0.1.0" },
    menuLocations: { header: { label: "Header" } },
    namedTemplates: { pages: { contact: { label: "Contact" } } },
    assets: [{ path: "./dist/style.css" }],
    ...files.manifest,
  };
  writeFileSync(join(dir, "theme.json"), files.rawManifest ?? JSON.stringify(manifest));
  mkdirSync(join(dir, "templates", "pages"), { recursive: true });
  writeFileSync(join(dir, "templates", "index.liquid"), "<main>index</main>");
  writeFileSync(join(dir, "templates", "pages", "contact.liquid"), "<main>contact</main>");
  writeFileSync(join(dir, "dist", "style.css"), "body{}");
  for (const [path, content] of Object.entries(files.extra ?? {})) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const VERSIONS = { coreVersion: "0.3.0", preactVersion: "11.2.0" };

/** A template that does not parse: the theme is refused when it is loaded. */
const BROKEN: ThemeFiles = { extra: { "templates/index.liquid": "{% if %}" } };

function discoverOne(files: ThemeFiles = {}, name = "theme-aurora"): DiscoveredTheme {
  const site = folder();
  const base = writeTheme(join(site, "base"), BASE_THEME);
  writeTheme(join(site, "aurora"), name, files);
  const [, theme] = discoverThemes({
    baseDir: base,
    themes: ["./aurora"],
    siteDir: site,
    ...VERSIONS,
  });
  if (theme === undefined) throw new Error("not discovered");
  return theme;
}

describe("discoverThemes", () => {
  it("lists the base theme, then those of cms.config.ts, by path and by package name", () => {
    const site = folder();
    const base = writeTheme(join(site, "base"), BASE_THEME);
    writeTheme(join(site, "themes", "aurora"), "theme-aurora");
    writeTheme(join(site, "node_modules", "@acme", "theme-dusk"), "@acme/theme-dusk");
    const themes = discoverThemes({
      baseDir: base,
      themes: ["./themes/aurora", "@acme/theme-dusk"],
      siteDir: join(site, "sub", ".."),
      ...VERSIONS,
    });
    expect(themes.map((theme) => [theme.name, theme.base, theme.problem])).toEqual([
      [BASE_THEME, true, null],
      ["theme-aurora", false, null],
      ["@acme/theme-dusk", false, null],
    ]);
    expect(themes[1]?.manifest?.namedTemplates).toEqual({
      pages: { contact: { label: "Contact", translations: {} } },
    });
  });

  it("never compiles a template to list it", () => {
    const theme = discoverOne(BROKEN);
    expect(theme.problem).toBeNull();
  });

  it("names a theme without package.json from theme.json, and needs its name and version there", () => {
    const named = discoverOne({ pkg: null, manifest: { name: "theme-aurora", version: "1.2.0" } });
    expect([named.name, named.version, named.problem]).toEqual(["theme-aurora", "1.2.0", null]);
    expect(discoverOne({ pkg: null, manifest: { version: "1.2.0" } }).problem).toEqual({
      field: "theme.json name",
      message: "A theme without package.json gives its name in theme.json",
    });
    expect(discoverOne({ pkg: null, manifest: { name: "theme-aurora" } }).problem).toEqual({
      field: "theme.json version",
      message: "A theme without package.json gives its version in theme.json",
    });
  });

  it.each<[string, ThemeFiles, string, RegExp]>([
    ["theme.json left out of files", { pkg: { files: ["dist"] } }, "package.json files", /files/],
    ["an invalid version", { pkg: { version: "1" } }, "package.json version", /version/],
    ["theme.json that is not JSON", { rawManifest: "{" }, "theme.json", /not valid JSON/],
    [
      "an invalid token",
      { manifest: { tokens: { colors: { primary: "red;}" } } } },
      "theme.json tokens.colors.primary",
      /Invalid color/,
    ],
    [
      "another name in theme.json",
      { manifest: { name: "theme-other" } },
      "theme.json name",
      /theme-other/,
    ],
    ["another version", { manifest: { version: "2.0.0" } }, "theme.json version", /2\.0\.0/],
    [
      "a CMS range that does not match",
      { manifest: { engines: { cms: "^1.0.0" } } },
      "theme.json engines.cms",
      /needs CMS \^1\.0\.0; this is 0\.3\.0/,
    ],
    [
      "an entry: a theme written in code",
      { manifest: { entry: "./dist/theme.js" } },
      "theme.json entry",
      /A theme has no entry: its templates are Liquid files/,
    ],
    [
      "a missing asset",
      { manifest: { assets: [{ path: "./dist/missing.css" }] } },
      "theme.json assets.0.path",
      /does not exist/,
    ],
  ])("refuses a theme with %s, naming the field", (_label, files, field, message) => {
    const theme = discoverOne(files);
    expect(theme.problem?.field).toBe(field);
    expect(theme.problem?.message).toMatch(message);
    expect(theme.manifest).toBeNull();
  });

  it("refuses a symlink that leads outside the package", () => {
    const site = folder();
    const base = writeTheme(join(site, "base"), BASE_THEME);
    writeFileSync(join(site, "secret.js"), "export default {};");
    const outsideAsset = writeTheme(join(site, "dusk"), "theme-dusk", {
      manifest: { assets: [{ path: "./dist/escape.css" }] },
    });
    symlinkSync(join(site, "secret.js"), join(outsideAsset, "dist", "escape.css"));
    const [, dusk] = discoverThemes({
      baseDir: base,
      themes: ["./dusk"],
      siteDir: site,
      ...VERSIONS,
    });
    expect(dusk?.problem).toEqual({
      field: "theme.json assets.0.path",
      message: "./dist/escape.css leads outside the package",
    });
  });

  it("refuses a missing package, a bad name and a name listed twice", () => {
    const site = folder();
    const base = writeTheme(join(site, "base"), BASE_THEME);
    writeTheme(join(site, "a"), "theme-aurora");
    writeTheme(join(site, "b"), "theme-aurora");
    const themes = discoverThemes({
      baseDir: base,
      themes: ["theme-missing", "Not A Name", "./a", "./b", "./nowhere"],
      siteDir: site,
      ...VERSIONS,
    });
    expect(themes.slice(1).map((theme) => theme.problem?.message)).toEqual([
      'The package "theme-missing" is not installed in the site\'s folder',
      '"Not A Name" is neither a package name nor a path',
      undefined,
      'Another theme is already called "theme-aurora" (./a)',
      "./nowhere is not a folder",
    ]);
  });
});

describe("loadTheme", () => {
  const problemOf = (files: ThemeFiles) => {
    try {
      loadTheme(discoverOne(files));
    } catch (error) {
      expect(error).toBeInstanceOf(ThemeLoadError);
      return (error as ThemeLoadError).problem;
    }
    throw new Error("Expected a refusal");
  };

  it("compiles a Liquid theme: its templates, its data blocks' queries, nothing run (ADR 0058)", () => {
    const theme = loadTheme(
      discoverOne({
        extra: {
          "templates/home.liquid": '{% data %}{ "posts": { "entries": "posts" } }{% enddata %}x',
        },
      }),
    );
    expect(theme.name).toBe("theme-aurora");
    expect(theme.liquid.templates.hasTemplate("home")).toBe(true);
    expect(theme.liquid.templates.hasNamedTemplate("pages", "contact")).toBe(true);
    expect(theme.queries).toEqual([
      {
        template: "templates/home",
        queries: { posts: expect.objectContaining({ kind: "entries" }) },
      },
    ]);
  });

  it("accepts an island with its script among the assets", () => {
    const theme = loadTheme(
      discoverOne({
        manifest: {
          islands: { "menu-toggle": { script: "./dist/toggle.js" } },
          assets: [{ path: "./dist/style.css" }, { path: "./dist/toggle.js" }],
        },
        extra: { "dist/toggle.js": "export default function toggle() {}\n" },
      }),
    );
    expect(Object.keys(theme.manifest.islands)).toEqual(["menu-toggle"]);
  });

  it("refuses a template that does not parse, naming the file and the line", () => {
    expect(problemOf(BROKEN)).toEqual({
      field: "templates",
      message: 'templates/index.liquid:1: invalid value expression: ""',
    });
  });

  it("refuses a named template theme.json declares without its file", () => {
    expect(
      problemOf({
        manifest: { namedTemplates: { pages: { contact: { label: "C" }, wide: { label: "W" } } } },
      }).field,
    ).toBe("templates");
  });
});

describe("createThemes", () => {
  async function setup(files: ThemeFiles = {}, baseFiles: ThemeFiles = {}) {
    const site = folder();
    const base = writeTheme(join(site, "base"), BASE_THEME, baseFiles);
    writeTheme(join(site, "aurora"), "theme-aurora", files);
    writeTheme(join(site, "dusk"), "theme-dusk", { manifest: { entry: "./dist/theme.js" } });
    const discovered = discoverThemes({
      baseDir: base,
      themes: ["./aurora", "./dusk"],
      siteDir: site,
      ...VERSIONS,
    });
    const test = await openTestDatabase("sqlite");
    databases.push(test);
    const session = sessionOf(test.database);
    const log = { info: vi.fn(), warn: vi.fn() };
    const themes = createThemes({ session, discovered, log, versions: VERSIONS });
    const notices = async () =>
      (await readSiteNotices(session)).map((notice) => [notice.code, notice.subject]).sort();
    const reboot = () => createThemes({ session, discovered, log, versions: VERSIONS });
    return { themes, log, notices, root: join(site, "aurora"), database: test.database, reboot };
  }

  it("activates the requested theme, and notes a refused one", async () => {
    const { themes, notices } = await setup();
    await themes.start("theme-aurora");
    expect(themes.active()?.name).toBe("theme-aurora");
    expect(await notices()).toEqual([["theme_refused", "theme:./dusk"]]);
  });

  it("falls back to the base theme when the requested one fails", async () => {
    const { themes, notices, log } = await setup(BROKEN);
    await themes.start("theme-aurora");
    expect(themes.active()?.name).toBe(BASE_THEME);
    expect(themes.requested()).toBe("theme-aurora");
    expect(await notices()).toEqual([
      ["theme_fallback", "theme:theme-aurora"],
      ["theme_refused", "theme:./dusk"],
    ]);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("uses the base theme"));
    await themes.start("theme-dusk");
    expect(themes.active()?.name).toBe(BASE_THEME);
  });

  it("has no theme when the base theme fails too", async () => {
    const { themes, notices } = await setup({}, BROKEN);
    await themes.start(BASE_THEME);
    expect(themes.active()).toBeNull();
    expect(await notices()).toEqual([
      ["theme_refused", "theme:./dusk"],
      ["theme_unavailable", `theme:${BASE_THEME}`],
    ]);
  });

  it("switches through the setting's effect, logging who, from and to", async () => {
    const { themes, log } = await setup();
    await themes.start(BASE_THEME);
    await expect(themes.effect.preview("theme-aurora")).resolves.toEqual({
      destructive: false,
      details: { theme: { from: BASE_THEME, to: "theme-aurora" } },
    });
    await themes.effect.apply("theme-aurora", { confirm: false, lockHeld: false });
    expect(themes.active()?.name).toBe(BASE_THEME);
    await themes.effect.committed?.("theme-aurora", {
      actor: { type: "user", id: "u1", role: "admin" },
    });
    expect(themes.active()?.name).toBe("theme-aurora");
    expect(log.info).toHaveBeenCalledWith(
      `Theme changed by user u1 from ${BASE_THEME} to theme-aurora`,
    );
    await expect(themes.effect.preview("theme-aurora")).resolves.toBeNull();
  });

  it("refuses an unusable theme in the admin, and stores it from an import", async () => {
    const { themes } = await setup();
    await themes.start(BASE_THEME);
    const refused = await themes.effect
      .apply("theme-dusk", { confirm: false, lockHeld: false })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ValidationError);
    expect((refused as ValidationError).issues[0]?.path).toEqual(["theme.active"]);
    await themes.effect.apply("theme-dusk", { confirm: true, lockHeld: true });
    await themes.effect.committed?.("theme-dusk", { actor: SYSTEM_ACTOR });
    expect(themes.active()?.name).toBe(BASE_THEME);
    expect(themes.requested()).toBe("theme-dusk");
  });

  it("never needs a restart: a theme is files (ADR 0058)", async () => {
    const { themes, root } = await setup();
    await themes.start("theme-aurora");
    writeTheme(root, "theme-aurora", { pkg: { version: "1.0.1" } });
    expect(themes.restartRequired()).toBe(false);
  });

  it("reloads the active theme from its folder when its files changed, and keeps it when they do not load", async () => {
    const { themes, root, log } = await setup();
    await themes.start("theme-aurora");
    const before = themes.active();
    expect(await themes.reload()).toBe(false);
    writeFileSync(join(root, "templates", "index.liquid"), "<main>changed</main>");
    expect(await themes.reload()).toBe(true);
    expect(themes.active()?.liquid.hash).not.toBe(before?.liquid.hash);
    expect(log.info).toHaveBeenCalledWith("The theme ./aurora changed on disk: reloaded");
    writeFileSync(join(root, "templates", "index.liquid"), "{% if %}");
    const kept = themes.active();
    expect(await themes.reload()).toBe(false);
    expect(themes.active()).toBe(kept);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringMatching(/^The theme \.\/aurora did not reload: templates: /),
    );
  });

  it("keeps the theme in use when its notices cannot be stored", async () => {
    const { themes, log } = await setup();
    await themes.start(BASE_THEME);
    const broken = createThemes({
      session: {} as unknown as Session,
      discovered: themes.available(),
      log,
    });
    await broken.start("theme-aurora");
    expect(broken.active()?.name).toBe("theme-aurora");
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining("The theme notices could not be stored"),
    );
  });

  it("is idempotent: the same value again changes nothing and logs nothing", async () => {
    const { themes, log, notices } = await setup();
    await themes.start(BASE_THEME);
    const actor = { type: "user", id: "u1", role: "admin" } as const;
    await themes.effect.committed?.("theme-aurora", { actor });
    const first = await notices();
    await themes.effect.committed?.("theme-aurora", { actor });
    expect(themes.active()?.name).toBe("theme-aurora");
    expect(await notices()).toEqual(first);
    expect(log.info).toHaveBeenCalledTimes(1);
  });
});

describe("the theme.active setting", () => {
  async function site() {
    const parts = await (async () => {
      const dir = folder();
      const base = writeTheme(join(dir, "base"), BASE_THEME);
      writeTheme(join(dir, "aurora"), "theme-aurora");
      writeTheme(join(dir, "broken"), "theme-broken", BROKEN);
      const test = await openTestDatabase("sqlite");
      databases.push(test);
      return { dir, base, test };
    })();
    const discovered = discoverThemes({
      baseDir: parts.base,
      themes: ["./aurora", "./broken"],
      siteDir: parts.dir,
      ...VERSIONS,
    });
    const session = sessionOf(parts.test.database);
    const log = { info: vi.fn(), warn: vi.fn() };
    const boot = async () => {
      const themes = createThemes({ session, discovered, log });
      const settings = createSettingsService({
        database: parts.test.database,
        settings: createSettingsRegistry(),
        env: {},
        effects: { "theme.active": themes.effect },
      });
      // The boot takes the same path as a change: the stored value, then the switch.
      await themes.start(String(await settings.value("theme.active")));
      const registry = await createSchemaRegistry({
        database: parts.test.database,
        logger: { info: () => {}, warn: () => {} },
      });
      const config = createConfigService({
        database: parts.test.database,
        registry,
        settings: settings.registry,
        env: {},
        effects: { "theme.active": themes.effect },
      });
      return { themes, settings, config };
    };
    const notices = async () =>
      (await readSiteNotices(session)).map((notice) => notice.code).sort();
    return { boot, log, notices };
  }

  const settingsFile = (theme: string) =>
    new Map([
      ["settings.json", JSON.stringify({ formatVersion: 1, settings: { "theme.active": theme } })],
    ]);

  it("stores an imported theme that is not available, uses the base theme and says so", async () => {
    const { boot, notices } = await site();
    const { themes, settings, config } = await boot();
    const imported = await config.import(settingsFile("theme-gone"), system);
    expect(imported.status).toBe("applied");
    expect(imported.notices).toEqual([
      expect.stringContaining(
        'The theme theme-gone cannot be used (theme.active: "theme-gone" is not an available theme)',
      ),
    ]);
    expect(await settings.value("theme.active")).toBe("theme-gone");
    expect(themes.active()?.name).toBe(BASE_THEME);
    expect(await notices()).toEqual(["theme_fallback"]);

    // Importing it again changes nothing; the next boot ends the same way.
    expect((await config.import(settingsFile("theme-gone"), system)).status).toBe("unchanged");
    const again = await boot();
    expect(again.themes.requested()).toBe("theme-gone");
    expect(again.themes.active()?.name).toBe(BASE_THEME);
    expect(await notices()).toEqual(["theme_fallback"]);
  });

  it("stores an imported theme whose templates fail, and answers with success", async () => {
    const { boot, notices } = await site();
    const { themes, settings, config } = await boot();
    const imported = await config.import(settingsFile("theme-broken"), system);
    expect(imported.status).toBe("applied");
    expect(imported.notices).toEqual([expect.stringContaining("templates/index.liquid:1")]);
    expect(await settings.value("theme.active")).toBe("theme-broken");
    expect(themes.active()?.name).toBe(BASE_THEME);
    expect(await notices()).toEqual(["theme_fallback"]);
  });

  it("switches from the admin, and a theme that is fine again is used at the next boot", async () => {
    const { boot, notices } = await site();
    const first = await boot();
    await first.config.import(settingsFile("theme-gone"), system);
    const changed = await first.settings.update({ "theme.active": "theme-aurora" }, system);
    expect(changed.notices).toEqual([]);
    expect(first.themes.active()?.name).toBe("theme-aurora");
    expect(await notices()).toEqual([]);
    expect((await boot()).themes.active()?.name).toBe("theme-aurora");
  });
});

describe("a theme's files", () => {
  const withFiles = (svg = "<svg/>") =>
    discoverOne({
      manifest: { assets: [{ path: "./dist/style.css" }, { path: "./dist/logo.svg" }] },
      extra: { "dist/logo.svg": svg },
    });

  it("are read at activation into a map from URL to file, with their type from the extension", async () => {
    const theme = withFiles();
    const active = loadTheme(theme);
    const { hash } = active.assets;
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    const css = `/assets/theme/theme-aurora/${hash}/dist/style.css`;
    expect(active.assets.url("./dist/style.css")).toBe(css);
    expect([...active.assets.files.keys()].sort()).toEqual([
      `/assets/theme/theme-aurora/${hash}/dist/logo.svg`,
      css,
    ]);
    const file = active.assets.files.get(css);
    expect(file?.type).toBe("text/css; charset=utf-8");
    expect(file?.kind).toBe("style");
    expect(new TextDecoder().decode(file?.body)).toBe("body{}");
    expect(() => active.assets.url("./dist/theme.js")).toThrow(/not among the theme's assets/);
  });

  it("are hashed by content: another content is another URL", async () => {
    const first = withFiles();
    const second = withFiles("<svg><g/></svg>");
    const a = readThemeAssets("theme-aurora", first.root ?? "", first.manifest as ThemeManifest);
    const b = readThemeAssets("theme-aurora", second.root ?? "", second.manifest as ThemeManifest);
    expect(a.hash).not.toBe(b.hash);
    const again = readThemeAssets(
      "theme-aurora",
      first.root ?? "",
      first.manifest as ThemeManifest,
    );
    expect(again.hash).toBe(a.hash);
  });

  it("are checked again at activation: a symlink placed after discovery is refused", async () => {
    const theme = withFiles();
    const outside = join(folder(), "secret.svg");
    writeFileSync(outside, "<svg/>");
    rmSync(join(theme.root ?? "", "dist", "logo.svg"));
    symlinkSync(outside, join(theme.root ?? "", "dist", "logo.svg"));
    const refused = (() => {
      try {
        return loadTheme(theme);
      } catch (error) {
        return error;
      }
    })();
    expect(refused).toBeInstanceOf(ThemeLoadError);
    expect((refused as ThemeLoadError).problem).toEqual({
      field: "theme.json assets.1.path",
      message: "./dist/logo.svg leads outside the package",
    });
  });

  it("weigh at most a limit in all, said with the real size", () => {
    const theme = withFiles(`<svg>${"x".repeat(2 * 1024 * 1024)}</svg>`);
    const refused = (() => {
      try {
        readThemeAssets(
          "theme-aurora",
          theme.root ?? "",
          theme.manifest as ThemeManifest,
          1024 * 1024,
        );
      } catch (error) {
        return error;
      }
      return undefined;
    })();
    expect(refused).toBeInstanceOf(ThemeAssetError);
    expect((refused as ThemeAssetError).message).toBe(
      "The theme's files weigh 2.0 MB in all; the limit is 1.0 MB, as they are held in memory",
    );
  });

  it("count only for the theme that is activated: the others are listed without being read", async () => {
    const site = folder();
    const big = `<svg>${"x".repeat(4096)}</svg>`;
    const base = writeTheme(join(site, "base"), BASE_THEME);
    writeTheme(join(site, "big"), "theme-big", {
      manifest: { assets: [{ path: "./dist/style.css" }, { path: "./dist/logo.svg" }] },
      extra: { "dist/logo.svg": big },
    });
    const discovered = discoverThemes({
      baseDir: base,
      themes: ["./big"],
      siteDir: site,
      ...VERSIONS,
    });
    expect(discovered[1]?.problem).toBeNull();
    const test = await openTestDatabase("sqlite");
    databases.push(test);
    const log = { info: vi.fn(), warn: vi.fn() };
    const themes = createThemes({
      session: sessionOf(test.database),
      discovered,
      log,
      assetsMaxBytes: 1024,
    });
    await themes.start(BASE_THEME);
    expect(themes.active()?.name).toBe(BASE_THEME);
    await themes.start("theme-big");
    expect(themes.active()?.name).toBe(BASE_THEME);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining("the limit is 0.0 MB, as they are held in memory"),
    );
  });
});

describe("a theme's tokens", () => {
  const manifest = ThemeManifestSchema.parse({
    engines: { cms: ">=0.1.0" },
    assets: [{ path: "./fonts/inter.woff2" }],
    tokens: {
      colors: { primary: "#112233", text: "#000" },
      spacing: { gap: "1rem" },
      typography: { body: { font: "inter", weight: 400 } },
    },
    fonts: {
      inter: {
        kind: "self-hosted",
        label: "Inter",
        family: "Inter",
        faces: [{ path: "./fonts/inter.woff2", weight: 400 }],
      },
      system: { kind: "system", label: "System", stack: ["system-ui", "sans-serif"] },
    },
  });
  const schema = themeTokenOverridesSchema(manifest);

  it("accept overrides of declared tokens, with declared fonts and weights", () => {
    const overrides = {
      colors: { primary: "oklch(60% 0.1 250)" },
      typography: { body: { font: "system", weight: 700 } },
    };
    expect(schema.parse(overrides)).toEqual(overrides);
    expect(schema.parse({})).toEqual({});
  });

  it("refuse an unknown token, an undeclared font, a missing weight and injections", () => {
    const paths = (value: unknown) =>
      schema.safeParse(value).error?.issues.map((issue) => issue.path.join("."));
    expect(paths({ colors: { accent: "#fff" } })).toEqual(["colors"]);
    expect(paths({ typography: { body: { font: "roboto" } } })).toEqual(["typography.body.font"]);
    expect(paths({ typography: { body: { font: "inter", weight: 700 } } })).toEqual([
      "typography.body.weight",
    ]);
    for (const value of ["red;}body{display:none", "url(https://x.example)", "</style>"]) {
      expect(schema.safeParse({ colors: { primary: value } }).success, value).toBe(false);
      expect(schema.safeParse({ spacing: { gap: value } }).success, value).toBe(false);
    }
  });

  it("are the defaults with the overrides on top", () => {
    expect(resolveTokens(manifest, { colors: { primary: "#fff" } })).toEqual({
      tokens: {
        colors: { primary: "#fff", text: "#000" },
        spacing: { gap: "1rem" },
        typography: { body: { font: "inter", weight: 400 } },
      },
      ignored: [],
    });
    expect(resolveTokens(manifest, "not overrides").tokens.colors["primary"]).toBe("#112233");
  });

  it("are resolved one at a time: what the theme no longer accepts is ignored, the rest applies", () => {
    const stored = {
      colors: { primary: "#fff", text: "#111", accent: "#f0f" },
      spacing: { gap: "url(x)" },
      typography: { body: { font: "dropped" } },
      shadows: {},
    };
    expect(resolveTokens(manifest, stored)).toEqual({
      tokens: {
        colors: { primary: "#fff", text: "#111" },
        spacing: { gap: "1rem" },
        typography: { body: { font: "inter", weight: 400 } },
      },
      ignored: ["colors.accent", "spacing.gap", "typography.body", "shadows"],
    });
  });

  it("are one setting per usable theme, keyed by its package name, with no override by default", () => {
    const site = folder();
    const base = writeTheme(join(site, "base"), BASE_THEME);
    writeTheme(join(site, "aurora"), "@acme/theme-aurora");
    writeTheme(join(site, "dusk"), "theme-dusk", { manifest: { entry: "./dist/theme.js" } });
    const discovered = discoverThemes({
      baseDir: base,
      themes: ["./aurora", "./dusk"],
      siteDir: site,
      ...VERSIONS,
    });
    const definitions = themeTokensSettings(discovered);
    expect(definitions.map((definition) => [definition.key, definition.default])).toEqual([
      [`theme.tokens.${BASE_THEME}`, {}],
      ["theme.tokens.@acme/theme-aurora", {}],
    ]);
    const registry = createSettingsRegistry({ definitions });
    expect(registry.get("theme.tokens.@acme/theme-aurora")).toBeDefined();
    expect(() =>
      createSettingsRegistry({ definitions: [{ key: "theme.x/y", schema: z.string() }] }),
    ).toThrow(/Invalid setting key/);
  });

  describe("in the config files", () => {
    async function siteWith(themes: readonly string[]) {
      const test = await openTestDatabase("sqlite");
      databases.push(test);
      const boot = async (names: readonly string[]) => {
        const site = folder();
        const base = writeTheme(join(site, "base"), BASE_THEME);
        for (const name of names) {
          writeTheme(join(site, name), name, {
            manifest: { tokens: { colors: { primary: "#000" } } },
          });
        }
        const discovered = discoverThemes({
          baseDir: base,
          themes: names.map((name) => `./${name}`),
          siteDir: site,
          ...VERSIONS,
        });
        const settings = createSettingsService({
          database: test.database,
          settings: createSettingsRegistry({ definitions: themeTokensSettings(discovered) }),
          env: {},
        });
        const registry = await createSchemaRegistry({
          database: test.database,
          logger: { info: () => {}, warn: () => {} },
        });
        const config = createConfigService({
          database: test.database,
          registry,
          settings: settings.registry,
          env: {},
        });
        return { settings, config };
      };
      return { first: await boot(themes), boot };
    }

    const file = (settings: Record<string, unknown>) =>
      new Map([["settings.json", JSON.stringify({ formatVersion: 1, settings })]]);

    it("are imported for a theme the site does not have: stored, with a notice, used when it appears", async () => {
      const { first, boot } = await siteWith([]);
      const key = "theme.tokens.theme-aurora";
      const imported = await first.config.import(
        file({ [key]: { colors: { primary: "#fff" } } }),
        system,
      );
      expect(imported.status).toBe("applied");
      expect(imported.notices).toEqual([
        `The theme theme-aurora is not available here: its tokens ("${key}") are stored, and used when it is`,
      ]);
      // They travel with the rest of the config: export, import, export gives the same bytes.
      const snapshot = await first.config.snapshot(system);
      const exported = JSON.parse(snapshot.files.get("settings.json") ?? "");
      expect(exported.settings[key]).toEqual({ colors: { primary: "#fff" } });
      await first.config.import(snapshot.files, system);
      expect([...(await first.config.snapshot(system)).files]).toEqual([...snapshot.files]);

      const later = await boot(["theme-aurora"]);
      expect(await later.settings.value(key)).toEqual({ colors: { primary: "#fff" } });
    });

    it("are refused by the grammar even for a theme the site does not have", async () => {
      const { first } = await siteWith([]);
      await expect(
        first.config.import(
          file({ "theme.tokens.theme-aurora": { colors: { primary: "red;}body{x:y" } } }),
          system,
        ),
      ).rejects.toMatchObject({ code: "config_invalid" });
    });
  });
});

describe("token overrides across a theme's versions", () => {
  async function version(test: TestDatabase, colors: Record<string, string>) {
    const site = folder();
    const base = writeTheme(join(site, "base"), BASE_THEME);
    writeTheme(join(site, "aurora"), "theme-aurora", { manifest: { tokens: { colors } } });
    const discovered = discoverThemes({
      baseDir: base,
      themes: ["./aurora"],
      siteDir: site,
      ...VERSIONS,
    });
    const settings = createSettingsService({
      database: test.database,
      settings: createSettingsRegistry({ definitions: themeTokensSettings(discovered) }),
      env: {},
    });
    const registry = await createSchemaRegistry({
      database: test.database,
      logger: { info: () => {}, warn: () => {} },
    });
    const config = createConfigService({
      database: test.database,
      registry,
      settings: settings.registry,
      env: {},
    });
    const manifest = discovered[1]?.manifest as ThemeManifest;
    return { settings, config, manifest };
  }

  const KEY = "theme.tokens.theme-aurora";
  const THREE = { primary: "#000", text: "#000", accent: "#000" };

  it("keeps every override stored, ignores the one a new version drops, and recovers it", async () => {
    const test = await openTestDatabase("sqlite");
    databases.push(test);
    const v1 = await version(test, THREE);
    const overrides = { colors: { primary: "#111", text: "#222", accent: "#333" } };
    await v1.settings.update({ [KEY]: overrides }, system);

    // Version 2 drops `accent`: the other two still apply.
    const v2 = await version(test, { primary: "#000", text: "#000" });
    expect(await v2.settings.value(KEY)).toEqual(overrides);
    expect(resolveTokens(v2.manifest, await v2.settings.value(KEY))).toEqual({
      tokens: { colors: { primary: "#111", text: "#222" }, spacing: {}, typography: {} },
      ignored: ["colors.accent"],
    });
    // The admin still cannot write a token the theme does not declare.
    await expect(
      v2.settings.update({ [KEY]: { colors: { accent: "#444" } } }, system),
    ).rejects.toBeInstanceOf(ValidationError);
    // Its export carries all three, and imports back with a notice.
    const snapshot = await v2.config.snapshot(system);
    expect(JSON.parse(snapshot.files.get("settings.json") ?? "").settings[KEY]).toEqual(overrides);
    const imported = await v2.config.import(snapshot.files, system);
    expect(imported.notices).toContain(
      `"${KEY}" has values that are not accepted here; they are stored and ignored: colors.accent`,
    );

    // Version 3 declares `accent` again: it comes back.
    const v3 = await version(test, THREE);
    expect(resolveTokens(v3.manifest, await v3.settings.value(KEY))).toEqual({
      tokens: {
        colors: { primary: "#111", text: "#222", accent: "#333" },
        spacing: {},
        typography: {},
      },
      ignored: [],
    });
  });
});

/** A theme whose index has a data block and, when given, the layout one (ADR 0058). */
function withData(index: Record<string, unknown>, layout?: Record<string, unknown>): ThemeFiles {
  const block = (queries: Record<string, unknown>) =>
    `{% data %}${JSON.stringify(queries)}{% enddata %}`;
  return {
    extra: {
      "templates/index.liquid": `${block(index)}<main>index</main>`,
      ...(layout !== undefined && { "layout.liquid": `${block(layout)}{{ content }}` }),
    },
  };
}

describe("template queries at activation", () => {
  const problemOf = (files: ThemeFiles) => {
    const error = (() => {
      try {
        loadTheme(discoverOne(files));
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(ThemeLoadError);
    return (error as ThemeLoadError).problem;
  };

  it("refuses a theme past a structural limit, naming the template", () => {
    const many = Object.fromEntries(
      Array.from({ length: 11 }, (_, i) => [`q${i}`, { entries: "posts" }]),
    );
    expect(problemOf(withData(many))).toEqual({
      field: "templates",
      message: "templates/index.liquid: Data block: the template declares 11 queries; at most 10",
    });
    expect(problemOf(withData({ all: { entries: "posts", limit: 500 } })).message).toMatch(
      /lists 500 entries; at most 100$/,
    );
    expect(
      problemOf(
        withData(
          { list: { entries: "posts", paginate: true } },
          { more: { entries: "news", paginate: true } },
        ),
      ).message,
    ).toBe(
      "templates/index.liquid: Data block: template.list and layout.more are both paginated; a page has at most one paginated query",
    );
  });

  it("gives notices of what the site lacks", async () => {
    const theme = loadTheme(
      discoverOne(
        withData({
          posts: {
            entries: "posts",
            order: { by: "position", direction: "asc" },
            expand: ["title"],
          },
          ghosts: { entries: "ghosts" },
          footer: { singleton: "footer" },
          colors: { terms: "colors" },
          header: { menu: "header" },
          sidebar: { menu: "sidebar" },
        }),
      ),
    );
    const test = await openTestDatabase("sqlite");
    databases.push(test);
    const registry = await createSchemaRegistry({
      database: test.database,
      collections: [
        {
          slug: "posts",
          labels: { singular: "Post", plural: "Posts" },
          fields: [{ name: "title", label: "Title", type: "text" }],
        },
      ],
      snapshotDirectory: folder(),
    });
    const messages = themeQueryNotices(theme, registry).map(
      ({ code, message }) => `${code}: ${message}`,
    );
    expect(messages).toEqual([
      'theme_query_reference: The query "posts" of "templates/index" expands "title", which is not a relation field of "posts": it gives null',
      'theme_query_reference: The query "posts" of "templates/index" sorts "posts" by position, which it does not have: it is sorted by publication date',
      'theme_query_reference: The query "ghosts" of "templates/index" reads the collection "ghosts", which the site does not have: it gives nothing',
      'theme_query_reference: The query "footer" of "templates/index" reads the singleton "footer", which the site does not have: it gives nothing',
      'theme_query_reference: The query "colors" of "templates/index" reads the taxonomy "colors", which the site does not have: it gives nothing',
      'theme_query_reference: The query "sidebar" of "templates/index" reads the menu location "sidebar", which theme.json does not declare: it gives nothing',
    ]);
    // Memoized: reading them again without a change computes nothing.
    expect(themeQueryNotices(theme, registry)).toBe(themeQueryNotices(theme, registry));
    const before = registry.revision();
    // A definition created later: its notice goes at once.
    await registry.collections.create(
      { slug: "ghosts", labels: { singular: "Ghost", plural: "Ghosts" }, fields: [] },
      system,
    );
    expect(registry.revision()).toBeGreaterThan(before);
    expect(themeQueryNotices(theme, registry).map(({ message }) => message)).not.toContainEqual(
      expect.stringContaining('"ghosts"'),
    );
  });
});
