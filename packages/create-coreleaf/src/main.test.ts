import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { nodeProblem } from "../bin/node-check.js";
import { type MainIO, run } from "./main.ts";
import {
  LOCKFILES,
  PNPM_WORKSPACE,
  packageManagerOf,
  packageNameOf,
  startersDir,
  writeSite,
} from "./site.ts";

const OWN_VERSION = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "create-coreleaf-"));
  folders.push(dir);
  return dir;
}

/** A terminal with the answers given, in order; an empty one takes the default. */
function io(cwd: string, answers: string[] = []) {
  const asked: string[] = [];
  const lines: string[] = [];
  const installs: string[] = [];
  const terminal: MainIO = {
    async ask(question, fallback) {
      asked.push(question);
      const answer = answers.shift() ?? "";
      return answer === "" ? fallback : answer;
    },
    log: (line) => lines.push(line),
    cwd,
    async install(dir, packageManager) {
      installs.push(`${packageManager} ${dir}`);
      return 0;
    },
  };
  return { terminal, asked, lines, installs, output: () => lines.join("\n") };
}

const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

describe("create-coreleaf", () => {
  it("asks the folder and the starter, writes the site, and installs it", async () => {
    const cwd = temp();
    const t = io(cwd, ["My Café Site", ""]);
    expect(await run([], { npm_config_user_agent: "pnpm/11.1.0 node/v24.22.3" }, t.terminal)).toBe(
      0,
    );
    expect(t.asked).toEqual(["The site's folder", "The starter (blank, blog)"]);
    const dir = join(cwd, "My Café Site");
    expect(t.installs).toEqual([`pnpm ${dir}`]);
    const pkg = JSON.parse(read(dir, "package.json")) as Record<string, unknown>;
    expect(pkg).toMatchObject({
      name: "my-cafe-site",
      private: true,
      scripts: { dev: "cms dev", start: "cms start", check: "cms check" },
      // The CMS of the creator's own version: the packages are published together.
      dependencies: { coreleaf: OWN_VERSION },
    });
    // The blank starter: its config names its theme, which is copied with it.
    expect(read(dir, "cms.config.ts")).toContain('defaultTheme: "starter"');
    expect(read(dir, "cms.config.ts")).toBe(
      readFileSync(join(startersDir(), "blank", "cms.config.ts"), "utf8"),
    );
    expect(read(dir, "themes/starter/theme.json")).toContain('"name": "starter"');
    expect(existsSync(join(dir, "content"))).toBe(false);
    expect(read(dir, "README.md")).toContain("The themes in `themes/` are yours");
    // AGENTS.md ends with the reference generated with the docs': the commands and the Liquid data.
    const agents = read(dir, "AGENTS.md");
    expect(agents).toContain("Run `pnpm check` on a theme or a plugin");
    expect(
      agents.endsWith(readFileSync(join(import.meta.dirname, "../agents-reference.md"), "utf8")),
    ).toBe(true);
    expect(agents).toContain("  cms dev [--port <n>]");
    expect(agents).toContain("| `site` | object |");
    expect(t.output()).toContain("  pnpm dev\nThen open http://localhost:3000/admin/");
  });

  it("asks nothing with --yes: the folder's name and the blank starter", async () => {
    const cwd = temp();
    const t = io(cwd);
    expect(await run(["my-site", "--yes"], {}, t.terminal)).toBe(0);
    expect(t.asked).toEqual([]);
    expect(t.installs).toEqual([`npm ${join(cwd, "my-site")}`]);
    expect(t.output()).toContain("with the blank starter");
    expect(t.output()).toContain("  npm run dev");
  });

  it("writes .env with mode 600 and two fresh secrets, and a .gitignore that keeps config/ for git", async () => {
    const cwd = temp();
    await run(["a", "-y", "--no-install"], {}, io(cwd).terminal);
    await run(["b", "-y", "--no-install"], {}, io(cwd).terminal);
    const env = read(join(cwd, "a"), ".env");
    expect(env).toMatch(/^CMS_AUTH_SECRET=[\w-]{43}$/m);
    expect(env).toMatch(/^CMS_ENCRYPTION_KEY=[\w+/]{43}=$/m);
    expect(env).not.toBe(read(join(cwd, "b"), ".env"));
    if (process.platform !== "win32") {
      expect(statSync(join(cwd, "a", ".env")).mode & 0o777).toBe(0o600);
    }
    const ignored = read(join(cwd, "a"), ".gitignore").split("\n");
    expect(ignored).toEqual(expect.arrayContaining([".env", "data/", "node_modules/"]));
    expect(ignored.some((line) => line.startsWith("config"))).toBe(false);
    // .env.example, for git: the same variables, without values.
    const example = read(join(cwd, "a"), ".env.example");
    const names = (text: string) => [...text.matchAll(/^([A-Z_]+)=(.*)$/gm)];
    expect(names(example).map((m) => m[1])).toEqual(names(env).map((m) => m[1]));
    expect(names(example).every((m) => m[2] === "")).toBe(true);
    expect(ignored).not.toContain(".env.example");
  });

  it("writes the blog starter with its theme, its packs and its pictures' credits", async () => {
    const cwd = temp();
    const t = io(cwd);
    expect(await run(["journal", "--starter", "blog", "--no-install"], {}, t.terminal)).toBe(0);
    const dir = join(cwd, "journal");
    expect(read(dir, "cms.config.ts")).toContain('defaultTheme: "field-notes"');
    expect(read(dir, "themes/field-notes/theme.json")).toContain('"name": "field-notes"');
    expect(existsSync(join(dir, "themes/field-notes/fonts/OFL-Fraunces.txt"))).toBe(true);
    // The default variant's packs, in content/, and their pictures.
    for (const file of [
      "content.en.json",
      "content.es.json",
      "media/logo.png",
      "media/tivoli-hills.jpg",
    ]) {
      expect(existsSync(join(dir, "content", file)), file).toBe(true);
    }
    expect(existsSync(join(dir, "content", "default"))).toBe(false);
    expect(existsSync(join(dir, "source"))).toBe(false);
    expect(read(dir, "CREDITS.md")).toContain("The Metropolitan Museum of Art");
    expect(t.output()).toContain("with the blog starter");
  });

  it("stops before writing when Yarn or Bun runs it, naming pnpm and npm", async () => {
    for (const agent of ["yarn/4.9.1 npm/? node/v24.22.3", "bun/1.3.2 npm/? node/v24.22.3"]) {
      const cwd = temp();
      const t = io(cwd, ["site", "blank"]);
      expect(await run(["site"], { npm_config_user_agent: agent }, t.terminal)).toBe(1);
      expect(t.asked).toEqual([]);
      expect(t.installs).toEqual([]);
      expect(t.output()).toContain("create the site with pnpm or npm");
      expect(t.output()).toContain("Nothing was written");
      expect(existsSync(join(cwd, "site"))).toBe(false);
    }
  });

  it("recommends WSL2 on Windows, and still writes the site", async () => {
    const cwd = temp();
    const t = io(cwd);
    const windows = { ...t.terminal, platform: "win32" };
    expect(await run(["site", "-y", "--no-install"], {}, windows)).toBe(0);
    expect(t.output()).toContain("inside WSL2");
    expect(existsSync(join(cwd, "site", "cms.config.ts"))).toBe(true);

    const other = io(temp());
    await run(["site", "-y", "--no-install"], {}, { ...other.terminal, platform: "linux" });
    expect(other.output()).not.toContain("WSL2");
  });

  it("installs nothing with --no-install, and says to", async () => {
    const t = io(temp());
    expect(await run(["site", "-y", "--no-install"], {}, t.terminal)).toBe(0);
    expect(t.installs).toEqual([]);
    expect(t.output()).toContain("  npm install\n  npm run dev");
  });

  it("never writes into a folder that has content", async () => {
    const cwd = temp();
    mkdirSync(join(cwd, "taken"));
    writeFileSync(join(cwd, "taken", "notes.txt"), "mine\n");
    const t = io(cwd);
    expect(await run(["taken", "-y"], {}, t.terminal)).toBe(1);
    expect(t.output()).toMatch(/taken is not empty \(1 entry\).*Nothing was written/);
    expect(t.installs).toEqual([]);
    mkdirSync(join(cwd, "empty"));
    expect(await run(["empty", "-y", "--no-install"], {}, io(cwd).terminal)).toBe(0);
  });

  it("refuses a starter it does not know, and an unknown option, before writing", async () => {
    const cwd = temp();
    const t = io(cwd);
    expect(await run(["site", "--starter", "shop"], {}, t.terminal)).toBe(1);
    expect(t.output()).toContain('There is no starter "shop"');
    const u = io(cwd);
    expect(await run(["site", "--force"], {}, u.terminal)).toBe(1);
    expect(u.output()).toContain("Usage: create-coreleaf");
    expect(() => statSync(join(cwd, "site"))).toThrow();
  });

  it("tells which package manager ran it, and makes a folder's name a package name", () => {
    expect(packageManagerOf({ npm_config_user_agent: "pnpm/11.1.0 npm/? node/v24" })).toBe("pnpm");
    expect(packageManagerOf({ npm_config_user_agent: "npm/11.6.0 node/v24" })).toBe("npm");
    expect(packageManagerOf({})).toBe("npm");
    expect(packageNameOf("Ñandú  Blog!")).toBe("nandu-blog");
    expect(packageNameOf("···")).toBe("coreleaf-site");
  });
});

describe("the Node check", () => {
  const range = "^24.0.0 || ^26.0.0";

  it("lets the Node versions in the range run, and stops the others with what they need", () => {
    expect(nodeProblem("24.0.0", range)).toBeNull();
    expect(nodeProblem("24.30.1", range)).toBeNull();
    expect(nodeProblem("26.15.1", range)).toBeNull();
    expect(nodeProblem("25.9.0", range)).toMatch(
      /CoreLeaf needs Node \^24\.0\.0 \|\| \^26\.0\.0, and this is Node 25\.9\.0/,
    );
    expect(nodeProblem("22.23.5", range)).toMatch(/Install Node 24 or 26.*Nothing was written/);
    expect(nodeProblem("27.0.0", range)).not.toBeNull();
    expect(nodeProblem("24.1.0", "^24.2.0 || ^26.0.0")).not.toBeNull();
    expect(() => nodeProblem("24.0.0", ">=24 <25")).toThrow(/must read/);
  });

  it("checks the range the CMS's server runs on", () => {
    const own = JSON.parse(read(join(import.meta.dirname, ".."), "package.json")) as {
      engines: { node: string };
    };
    const server = JSON.parse(
      read(join(import.meta.dirname, "../../../apps/server"), "package.json"),
    ) as { engines: { node: string } };
    expect(own.engines.node).toBe(server.engines.node);
  });

  it("writes the lockfile it was published with, and a pnpm site's release-age exclusions", () => {
    const base = { starter: "blank", version: "0.6.0", nodeRange: "^24.0.0 || ^26.0.0" } as const;
    const pnpmSite = join(temp(), "a");
    const pnpmLock = "lockfileVersion: '9.0'\n";
    const written = writeSite({
      ...base,
      dir: pnpmSite,
      name: "A",
      packageManager: "pnpm",
      lockfile: pnpmLock,
    });
    expect(written).toContain("pnpm-workspace.yaml");
    expect(read(pnpmSite, "pnpm-workspace.yaml")).toBe(PNPM_WORKSPACE);
    expect(PNPM_WORKSPACE).not.toMatch(/^minimumReleaseAge:/m);
    expect(read(pnpmSite, "pnpm-lock.yaml")).toBe(pnpmLock);

    const npmSite = join(temp(), "b");
    const npmLock = JSON.stringify({
      name: "site",
      lockfileVersion: 3,
      packages: { "": { name: "site" } },
    });
    writeSite({ ...base, dir: npmSite, name: "My Blog", packageManager: "npm", lockfile: npmLock });
    const lock = JSON.parse(read(npmSite, "package-lock.json")) as {
      name: string;
      packages: Record<string, { name: string }>;
    };
    expect([lock.name, lock.packages[""]?.name]).toEqual(["my-blog", "my-blog"]);
    expect(() => read(npmSite, "pnpm-workspace.yaml")).toThrow();

    const bare = join(temp(), "c");
    expect(
      writeSite({ ...base, dir: bare, name: "C", packageManager: "npm", lockfile: null }),
    ).not.toContain("package-lock.json");
  });

  it("writes a Dockerfile for its package manager, and a .dockerignore that keeps secrets and data out", () => {
    const base = { starter: "blank", version: "0.6.0", nodeRange: "^24.0.0 || ^26.0.0" } as const;
    for (const packageManager of ["pnpm", "npm"] as const) {
      const dir = join(temp(), packageManager);
      const written = writeSite({ ...base, dir, name: "A", packageManager, lockfile: null });
      expect(written).toEqual(expect.arrayContaining(["Dockerfile", ".dockerignore"]));
      const docker = read(dir, "Dockerfile");
      // glibc, for sharp's prebuilt binaries; installed from the lockfile, without dev dependencies.
      expect(docker).toMatch(/^FROM node:24-slim AS deps$/m);
      expect(docker).toContain(`COPY package.json ${LOCKFILES[packageManager]}`);
      expect(docker).toContain(
        packageManager === "pnpm" ? "pnpm install --frozen-lockfile --prod" : "npm ci --omit=dev",
      );
      // Not root, one volume for what the site writes.
      expect(docker).toMatch(/^USER node$/m);
      expect(docker).toMatch(/^VOLUME \/data$/m);
      expect(docker).toContain("CMS_DATA_DIR=/data");
      // A health check without curl, and the exec form, so SIGTERM reaches Node.
      expect(docker).toMatch(/^HEALTHCHECK .*\n\s+CMD \["node", "-e", ".*\/api\/health/m);
      expect(docker).not.toContain("curl ");
      expect(docker).toMatch(/^CMD \["node", "node_modules\/coreleaf\/bin\/cms\.js", "start"\]$/m);
      const ignored = read(dir, ".dockerignore").split("\n");
      expect(ignored).toEqual(
        expect.arrayContaining([
          ".env",
          ".env.*",
          "!.env.example",
          "data/",
          "node_modules/",
          ".git/",
        ]),
      );
      // The theme, cms.config.ts, config/ and content/ go into the image.
      for (const kept of ["themes/", "config/", "content/", "cms.config.ts"])
        expect(ignored).not.toContain(kept);
    }
  });

  it("installs in the image with the pnpm major the repository uses", () => {
    const repo = JSON.parse(read(join(import.meta.dirname, "../../.."), "package.json")) as {
      packageManager: string;
    };
    const major = repo.packageManager.replace(/^pnpm@/, "").split(".")[0];
    expect(read(join(import.meta.dirname, "../docker"), "Dockerfile.pnpm")).toContain(
      `npm install --global pnpm@${major}\n`,
    );
  });
});
