import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readSiteNotices, SYSTEM_ACTOR } from "@coreleaf/core";
import { sessionOf } from "@coreleaf/db";
import { BASE_THEME, SETTINGS_FILE } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import type { Server } from "./boot.ts";
import { writeTestTheme } from "./public/fixture-theme.ts";
import { bootTestServer, testFolder } from "./test-helpers.ts";

/** `cms.config.ts` `defaultTheme` (ADR 0064): the theme a site uses until one is chosen. */
const system = { actor: SYSTEM_ACTOR };

/** A site with the themes `starter` and `other`, and this `cms.config.ts`. */
function site(config: Record<string, unknown>): string {
  const folder = testFolder();
  for (const name of ["starter", "other"]) writeTestTheme(join(folder, "themes", name), { name });
  configure(folder, config);
  return folder;
}

/**
 * Each config goes to a file of its own: a process imports a module once, and
 * these tests start the same site again in one process.
 */
const configFiles = new Map<string, string>();
let written = 0;

function configure(
  folder: string,
  config: Record<string, unknown>,
  themes = ["./themes/starter", "./themes/other"],
): void {
  written += 1;
  const file = join(folder, `cms.config.${written}.ts`);
  writeFileSync(file, `export default ${JSON.stringify({ themes, ...config })};\n`);
  configFiles.set(folder, file);
}

/** The site started again on the same database, with its last config. */
const boot = (folder: string): Promise<Server> =>
  bootTestServer({ CMS_SITE_DIR: folder, CMS_CONFIG_FILE: configFiles.get(folder) ?? "" });

const active = (server: Server) => server.themes.active()?.name;

async function fallbackNotices(server: Server): Promise<string[]> {
  return (await readSiteNotices(sessionOf(server.database)))
    .filter((notice) => notice.code === "theme_fallback")
    .map((notice) => notice.message);
}

const settingsFile = async (server: Server): Promise<Record<string, unknown>> => {
  const snapshot = await server.config.snapshot(system);
  const file = snapshot.files.get(SETTINGS_FILE);
  if (file === undefined) throw new Error(`The export has no ${SETTINGS_FILE}`);
  return (JSON.parse(file) as { settings: Record<string, unknown> }).settings;
};

describe("defaultTheme", () => {
  it("is used without one; the base theme is used without it", async () => {
    expect(active(await boot(site({})))).toBe(BASE_THEME);
    const server = await boot(site({ defaultTheme: "starter" }));
    expect(active(server)).toBe("starter");
    expect(await server.settings.value("theme.active")).toBe("starter");
  });

  it("gives way to the theme chosen in Appearance, which gives way to settings", async () => {
    const folder = site({ defaultTheme: "starter" });
    const first = await boot(folder);
    await first.settings.update({ "theme.active": "other" }, system);
    expect(active(first)).toBe("other");
    expect(active(await boot(folder))).toBe("other");

    configure(folder, { defaultTheme: "starter", settings: { "theme.active": BASE_THEME } });
    expect(active(await boot(folder))).toBe(BASE_THEME);

    // A fixed setting is stored at boot, as every one is: without the lock, it stays.
    configure(folder, { defaultTheme: "starter" });
    expect(active(await boot(folder))).toBe(BASE_THEME);
  });

  it("keeps the base theme chosen by hand after a restart", async () => {
    const folder = site({ defaultTheme: "starter" });
    const first = await boot(folder);
    await first.settings.update({ "theme.active": BASE_THEME }, system);
    expect(active(first)).toBe(BASE_THEME);
    expect(active(await boot(folder))).toBe(BASE_THEME);
  });

  it("names a theme the site does not have: the base theme, with a notice", async () => {
    const server = await boot(site({ defaultTheme: "missing" }));
    expect(active(server)).toBe(BASE_THEME);
    expect(await fallbackNotices(server)).toEqual([
      expect.stringContaining(
        "The default theme missing (defaultTheme in cms.config.ts) cannot be used",
      ),
    ]);
  });

  it("takes over when the chosen theme leaves the site, but not when it breaks", async () => {
    const folder = site({ defaultTheme: "starter" });
    const first = await boot(folder);
    await first.settings.update({ "theme.active": "other" }, system);

    // Broken: the base theme, since the default could be the one that broke.
    writeFileSync(join(folder, "themes", "other", "theme.json"), "{");
    expect(active(await boot(folder))).toBe(BASE_THEME);

    // Gone from cms.config.ts: the default theme, with a notice.
    configure(folder, { defaultTheme: "starter" }, ["./themes/starter"]);
    const gone = await boot(folder);
    expect(active(gone)).toBe("starter");
    expect(gone.themes.requested()).toBe("other");
    expect(await fallbackNotices(gone)).toEqual([
      "The theme other is not on this site; the site uses its default theme, starter (defaultTheme in cms.config.ts)",
    ]);
  });

  it("is never stored nor exported, so changing it shows no difference", async () => {
    const folder = site({ defaultTheme: "starter" });
    const first = await boot(folder);
    expect(await settingsFile(first)).not.toHaveProperty(["theme.active"]);
    const { hash } = await first.config.snapshot(system);

    configure(folder, { defaultTheme: "other" });
    const second = await boot(folder);
    expect(active(second)).toBe("other");
    expect((await second.config.snapshot(system)).hash).toBe(hash);

    // A choice is a choice: it is exported.
    await second.settings.update({ "theme.active": BASE_THEME }, system);
    expect(await settingsFile(second)).toHaveProperty(["theme.active"], BASE_THEME);
  });
});
