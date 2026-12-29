import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionOf } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase } from "@coreleaf/db/testing";
import { BASE_THEME } from "@coreleaf/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CapabilityRegistry,
  createCapabilityRegistry,
  ForbiddenError,
  userActor,
} from "./access.ts";
import { ConflictError, ValidationError } from "./errors.ts";
import { createPackageStore, uploadedChoices } from "./package-store.ts";
import { readSiteNotices } from "./site-notices.ts";
import { discoverThemes } from "./theme-discovery.ts";
import { readThemeVersions } from "./theme-versions.ts";
import { createThemes } from "./themes.ts";
import { type FixtureEntry, writeZip } from "./zip-fixture.test-data.ts";

const folders: string[] = [];
const databases: TestDatabase[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  for (const database of databases.splice(0)) await database.dispose();
});

const VERSIONS = { coreVersion: "0.3.0", preactVersion: "11.2.0" };
const admin = { actor: userActor("00000000-0000-7000-8000-000000000001", "admin") };
const editor = { actor: userActor("00000000-0000-7000-8000-000000000002", "editor") };

/** The capabilities of a site where a role may manage themes but not install code. */
function themesOnly(real: CapabilityRegistry): CapabilityRegistry {
  const can: CapabilityRegistry["can"] = (actor, capability) =>
    capability !== "plugins:install" && real.can(actor, capability);
  return {
    ...real,
    can,
    require(actor, capability, action) {
      if (!can(actor, capability)) {
        throw new ForbiddenError(`Cannot ${action ?? capability}`, capability);
      }
    },
  };
}

/** An uploaded Liquid theme (ADR 0058): a zip's entries. */
function theme(version: string) {
  return [
    { name: "package.json", data: JSON.stringify({ name: "theme-aurora", version }) },
    {
      name: "theme.json",
      data: JSON.stringify({
        engines: { cms: ">=0.1.0" },
        tokens: { colors: { accent: "#123456" } },
      }),
    },
    { name: "templates/index.liquid", data: `<main>${version}</main>` },
  ] satisfies FixtureEntry[];
}

/** A stored version whose template no longer parses, as a damaged disk would leave it. */
function damage(store: ReturnType<typeof createPackageStore>, version: string): void {
  writeFileSync(
    join(store.folderOf("theme"), "theme-aurora", version, "templates", "index.liquid"),
    "{% if %}",
  );
}

async function setup(options: { capabilities?: CapabilityRegistry } = {}) {
  const site = mkdtempSync(join(tmpdir(), "cms-theme-versions-"));
  folders.push(site);
  const base = join(site, "base");
  mkdirSync(base);
  writeFileSync(join(base, "package.json"), JSON.stringify({ name: BASE_THEME, version: "1.0.0" }));
  writeFileSync(join(base, "theme.json"), JSON.stringify({ engines: { cms: ">=0.1.0" } }));
  mkdirSync(join(base, "templates"));
  writeFileSync(join(base, "templates", "index.liquid"), "<main>base</main>");
  const store = createPackageStore({ dataDir: join(site, "data"), versions: VERSIONS });
  let n = 0;
  const upload = async (entries: readonly FixtureEntry[]) =>
    store.store(writeZip(join(site, `up-${n++}.zip`), entries), { declared: () => false });
  const test = await openTestDatabase("sqlite");
  databases.push(test);
  const session = sessionOf(test.database);
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const changed = vi.fn();
  const log = { info: vi.fn(), warn: vi.fn() };
  /** The themes service as a boot builds it: the stored versions read first. */
  const boot = async () => {
    const pinned = await readThemeVersions(session);
    const discovered = discoverThemes({
      baseDir: base,
      themes: [],
      siteDir: site,
      ...VERSIONS,
      uploaded: uploadedChoices(store, "theme", (name) => pinned[name]?.version ?? null),
    });
    return createThemes({
      session,
      discovered,
      log,
      uploads: { store, allowed: true, versions: VERSIONS, capabilities, pinned, changed },
    });
  };
  /** Activates a theme as the setting's effect does, for `actor`. */
  const activate = async (
    themes: Awaited<ReturnType<typeof boot>>,
    name: string,
    actor = admin,
  ) => {
    await themes.effect.apply(name, { confirm: false, lockHeld: false, actor: actor.actor });
    await themes.effect.committed?.(name, actor);
  };
  const notices = async () =>
    (await readSiteNotices(session)).map((notice) => [notice.code, notice.subject]).sort();
  return { store, upload, boot, activate, changed, session, notices };
}

describe("the versions of an uploaded theme (ADR 0044)", () => {
  it("fixes its version when it is first activated, and keeps it across a newer upload and a restart", async () => {
    const { upload, boot, activate, session } = await setup();
    await upload(theme("1.0.0"));
    let themes = await boot();
    expect(themes.versionsOf("theme-aurora")).toMatchObject({
      pinned: false,
      activationRunsNewCode: true,
    });
    await activate(themes, "theme-aurora");
    expect(await readThemeVersions(session)).toEqual({
      "theme-aurora": { version: "1.0.0", from: null },
    });
    await upload(theme("1.1.0"));
    expect(themes.active()?.version).toBe("1.0.0");
    themes = await boot();
    await themes.start("theme-aurora");
    expect(themes.active()?.version).toBe("1.0.0");
    expect(themes.versionsOf("theme-aurora")).toEqual({
      pinned: true,
      updates: ["1.1.0"],
      rollback: null,
      previousVersions: [],
      activationRunsNewCode: false,
    });
  });

  it("runs uploaded code that never ran only for whoever may install code", async () => {
    const real = createCapabilityRegistry();
    const { upload, boot, activate } = await setup({ capabilities: themesOnly(real) });
    await upload(theme("1.0.0"));
    const themes = await boot();
    await themes.start(BASE_THEME);
    await expect(activate(themes, "theme-aurora")).rejects.toBeInstanceOf(ForbiddenError);
    expect(themes.active()?.name).toBe(BASE_THEME);
    await expect(themes.useVersion("theme-aurora", "1.0.0", admin)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("lets theme:manage activate again a version that already ran", async () => {
    const real = createCapabilityRegistry();
    const first = await setup();
    await first.upload(theme("1.0.0"));
    // Activated once by an admin who may install code: its version is fixed.
    await first.activate(await first.boot(), "theme-aurora");
    const themes = createThemes({
      session: first.session,
      discovered: discoverThemes({
        baseDir: join(first.store.folderOf("theme"), "..", "..", "base"),
        themes: [],
        siteDir: first.store.folderOf("theme"),
        ...VERSIONS,
        uploaded: uploadedChoices(first.store, "theme", () => "1.0.0"),
      }),
      log: { info: vi.fn(), warn: vi.fn() },
      uploads: {
        store: first.store,
        allowed: true,
        versions: VERSIONS,
        capabilities: themesOnly(real),
        pinned: await readThemeVersions(first.session),
      },
    });
    await first.activate(themes, "theme-aurora");
    expect(themes.active()?.name).toBe("theme-aurora");
  });

  it("updates the active theme without a restart, and rolls back", async () => {
    const { upload, boot, activate, changed, session, notices } = await setup();
    await upload(theme("1.0.0"));
    const themes = await boot();
    await activate(themes, "theme-aurora");
    await upload(theme("1.1.0"));
    await themes.useVersion("theme-aurora", "1.1.0", admin);
    expect(themes.active()?.version).toBe("1.1.0");
    expect(changed).toHaveBeenCalledTimes(1);
    // A theme is files (ADR 0058): nothing stays in memory, nothing to restart.
    expect(themes.restartRequired()).toBe(false);
    expect((await notices()).map(([code]) => code)).not.toContain("restart_recommended");
    expect(await readThemeVersions(session)).toEqual({
      "theme-aurora": { version: "1.1.0", from: "1.0.0" },
    });
    expect(themes.versionsOf("theme-aurora").rollback).toBe("1.0.0");
    // A rollback is not an update: nothing is left to roll back to.
    await themes.useVersion("theme-aurora", "1.0.0", admin);
    expect(themes.active()?.version).toBe("1.0.0");
    expect(themes.versionsOf("theme-aurora")).toMatchObject({ updates: ["1.1.0"], rollback: null });
  });

  it("changes nothing when the new version does not load", async () => {
    const { store, upload, boot, activate, changed, session } = await setup();
    await upload(theme("1.0.0"));
    const themes = await boot();
    await activate(themes, "theme-aurora");
    await upload(theme("1.1.0"));
    damage(store, "1.1.0");
    await expect(themes.useVersion("theme-aurora", "1.1.0", admin)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(themes.active()?.version).toBe("1.0.0");
    expect(changed).not.toHaveBeenCalled();
    expect((await readThemeVersions(session))["theme-aurora"]).toEqual({
      version: "1.0.0",
      from: null,
    });
  });

  it("only fixes another version for a theme not active, running nothing", async () => {
    const { store, upload, boot, activate, changed, session } = await setup();
    await upload(theme("1.0.0"));
    const themes = await boot();
    await activate(themes, "theme-aurora");
    await activate(themes, BASE_THEME);
    await upload(theme("1.1.0"));
    // Damaged on disk: never compiled, the theme is not active.
    damage(store, "1.1.0");
    await themes.useVersion("theme-aurora", "1.1.0", admin);
    expect(themes.active()?.name).toBe(BASE_THEME);
    expect(changed).not.toHaveBeenCalled();
    expect((await readThemeVersions(session))["theme-aurora"]?.version).toBe("1.1.0");
  });

  it("falls back to the base theme when its fixed version is gone, never to another upload", async () => {
    const { store, upload, boot, activate, notices } = await setup();
    await upload(theme("1.0.0"));
    await upload(theme("1.1.0"));
    let themes = await boot();
    await activate(themes, "theme-aurora");
    await store.remove("theme", "theme-aurora", "1.1.0");
    await upload(theme("1.2.0"));
    themes = await boot();
    await themes.start("theme-aurora");
    expect(themes.active()?.name).toBe(BASE_THEME);
    expect(await notices()).toContainEqual(["theme_fallback", "theme:theme-aurora"]);
    // System offers the newest older version kept.
    expect(themes.versionsOf("theme-aurora").rollback).toBe("1.0.0");
  });

  it("keeps the version in use and the two previous ones", async () => {
    const { store, upload, boot, activate } = await setup();
    await upload(theme("1.0.0"));
    const themes = await boot();
    await activate(themes, "theme-aurora");
    for (const version of ["1.1.0", "1.2.0", "1.3.0"]) {
      await upload(theme(version));
      await themes.useVersion("theme-aurora", version, admin);
    }
    // Nothing stays in memory (ADR 0058): 1.0.0, older than the two kept, is gone.
    expect(store.versions("theme", "theme-aurora").map((item) => item.version)).toEqual([
      "1.3.0",
      "1.2.0",
      "1.1.0",
    ]);
    expect(
      await themes.deletePreviousVersions("theme-aurora", editor).catch((e) => e),
    ).toBeInstanceOf(ForbiddenError);
  });

  it("deletes the previous versions on confirmation, saying when it ends the rollback", async () => {
    const { store, upload, boot, activate } = await setup();
    await upload(theme("1.0.0"));
    await upload(theme("1.1.0"));
    const themes = await boot();
    // Fixed at 1.1.0 without running 1.0.0.
    await activate(themes, "theme-aurora");
    expect(await themes.deletePreviousVersions("theme-aurora", admin)).toEqual({
      status: "needsConfirmation",
      versions: ["1.0.0"],
      endsRollback: true,
    });
    expect(
      await themes.deletePreviousVersions("theme-aurora", { ...admin, confirm: true }),
    ).toEqual({ status: "deleted", versions: ["1.0.0"] });
    expect(store.versions("theme", "theme-aurora").map((item) => item.version)).toEqual(["1.1.0"]);
    expect(themes.versionsOf("theme-aurora").rollback).toBeNull();
  });

  it("refuses to change the version of a theme the deployment installs", async () => {
    const { boot } = await setup();
    const themes = await boot();
    await expect(themes.useVersion(BASE_THEME, "2.0.0", admin)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });
});
