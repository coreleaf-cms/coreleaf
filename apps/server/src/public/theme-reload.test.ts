import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, testFolder } from "../test-helpers.ts";

/**
 * A local theme in development (ADR 0058): a change to its files shows at
 * the next request, without a restart; the page cache is emptied.
 */

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A theme without package.json: theme.json names it (ADR 0026). */
function site(watchThemes: boolean) {
  const folder = testFolder();
  const theme = join(folder, "my-theme");
  write(theme, {
    "theme.json": JSON.stringify({
      name: "theme-local",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      assets: [{ path: "./styles.css" }],
    }),
    "styles.css": "body{color:red}",
    "templates/index.liquid": "<h1>{{ 'hello' | t }}</h1>",
    "locales/en.json": '{ "hello": "First" }',
  });
  const config = join(folder, "cms.config.ts");
  writeFileSync(
    config,
    `export default ${JSON.stringify({ themes: ["./my-theme"], settings: { "theme.active": "theme-local" } })};\n`,
  );
  return { theme, env: { CMS_SITE_DIR: folder }, watchThemes };
}

async function home(server: Server) {
  const html = await (await server.app.request("/")).text();
  return {
    heading: /<h1>([^<]*)<\/h1>/.exec(html)?.[1],
    style: /href="([^"]*styles\.css)"/.exec(html)?.[1],
  };
}

describe("a local theme in development", () => {
  it("is used without package.json, and a change to a template, a style or a locale shows at the next request", async () => {
    const { theme, env } = site(true);
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    // The helper closes the server after the test, and its watchers with it.
    const server = await bootTestServer(env, { watchThemes: true, logger });
    expect(server.themes.active()?.name).toBe("theme-local");
    const first = await home(server);
    expect(first.heading).toBe("First");
    // Cached: the same page again, until the theme changes.
    expect((await home(server)).heading).toBe("First");

    write(theme, { "locales/en.json": '{ "hello": "Second" }', "styles.css": "body{}" });
    await vi.waitFor(async () => expect((await home(server)).heading).toBe("Second"), {
      timeout: 5000,
      interval: 50,
    });
    expect((await home(server)).style).not.toBe(first.style);

    write(theme, { "templates/index.liquid": "<h1>Third</h1>" });
    await vi.waitFor(async () => expect((await home(server)).heading).toBe("Third"), {
      timeout: 5000,
      interval: 50,
    });

    // A template that does not parse leaves the last one in use, and the log says why.
    write(theme, { "templates/index.liquid": "<h1>{% if %}</h1>" });
    await vi.waitFor(
      () =>
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringMatching(/^The theme \.\/my-theme did not reload: templates: /),
        ),
      { timeout: 5000, interval: 50 },
    );
    expect((await home(server)).heading).toBe("Third");
  });

  it("is read once without watchThemes, as in production", async () => {
    const { theme, env } = site(false);
    const server = await bootTestServer(env);
    expect((await home(server)).heading).toBe("First");
    write(theme, { "templates/index.liquid": "<h1>Changed</h1>" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await home(server)).heading).toBe("First");
  });
});
