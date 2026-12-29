import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { PassThrough } from "node:stream";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import type { Server } from "../boot.ts";
import { run } from "../cli.ts";
import { bootTestServer, testFolder } from "../test-helpers.ts";

/**
 * The `blank` starter's theme, which "Your first theme" explains (ADR 0058),
 * and the handbook's steps that add to it: a folder of Liquid files without
 * package.json, the site's default theme (ADR 0064).
 */
const ROOT = join(import.meta.dirname, "../../../..");
const STARTER = join(ROOT, "starters/blank/themes/starter");
const STEPS = join(ROOT, "fixtures/theme-steps");
const system = { actor: SYSTEM_ACTOR };

function filesOf(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((path) =>
    statSync(join(dir, path)).isFile(),
  );
}

/**
 * The starter's theme with these steps applied, as the handbook says: a JSON
 * file is merged into the theme's, key by key; any other file is added or
 * replaces the theme's.
 */
function themeWith(steps: readonly string[]): { site: string; theme: string } {
  const site = testFolder();
  const theme = join(site, "themes", "starter");
  cpSync(STARTER, theme, { recursive: true });
  for (const step of steps) {
    const from = join(STEPS, step);
    for (const path of filesOf(from)) {
      const target = join(theme, path);
      if (path.endsWith(".json")) {
        const merged = {
          ...(JSON.parse(readFileSync(target, "utf8")) as Record<string, unknown>),
          ...(JSON.parse(readFileSync(join(from, path), "utf8")) as Record<string, unknown>),
        };
        writeFileSync(target, `${JSON.stringify(merged, null, 2)}\n`);
      } else {
        cpSync(join(from, path), target);
      }
    }
  }
  return { site, theme };
}

/** Checked as an upload, as `cms check --upload` does before a zip is sent. */
async function checked(theme: string): Promise<string> {
  const result = await run(["check", "--upload", theme], { INIT_CWD: tmpdir() }, new PassThrough());
  expect(result.exitCode).toBe(0);
  expect(result.output).toMatch(/No problems\.$/);
  return result.output;
}

async function boot(site: string, theme: string): Promise<Server> {
  writeFileSync(
    join(site, "cms.config.ts"),
    `export default ${JSON.stringify({ themes: [`./${relative(site, theme)}`], defaultTheme: "starter" })};\n`,
  );
  const server = await bootTestServer({ CMS_SITE_DIR: site });
  await server.settings.update({ siteName: "Notebook", "site.tagline": "Short notes" }, system);
  return server;
}

const doc = (text: string) => ({
  type: "doc",
  version: 1,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

async function visit(server: Server, path: string) {
  const res = await server.app.request(path);
  return { status: res.status, html: await res.text() };
}

async function publishPost(server: Server): Promise<string> {
  const post = await server.entries.create(
    "posts",
    {
      values: { title: "First <note>", body: doc("Hello") },
      status: "published",
      publishedAt: "2026-03-04T12:00:00.000Z",
    },
    system,
  );
  return `/${post.slug}`;
}

describe("the blank starter's theme", () => {
  it("passes the check, and says on an empty front page which file to edit", async () => {
    const { site, theme } = themeWith([]);
    await checked(theme);
    const server = await boot(site, theme);
    expect(server.themes.active()?.name).toBe("starter");
    const home = await visit(server, "/");
    expect(home.status).toBe(200);
    expect(home.html).toContain("<h1>Notebook</h1>");
    expect(home.html).toContain("<code>themes/starter/templates/home.liquid</code>");
    expect(home.html).toContain('<a href="http://localhost:3000/admin">Open the admin</a>');
  });

  it("renders the front page, a post, a page with its data block, and the 404", async () => {
    const { site, theme } = themeWith([]);
    const server = await boot(site, theme);
    const postUrl = await publishPost(server);
    await server.entries.create(
      "pages",
      { values: { title: "About", body: doc("Who writes") }, status: "published" },
      system,
    );

    const home = await visit(server, "/");
    expect(home.html).toContain('<p class="tagline">Short notes</p>');
    expect(home.html).toContain(`<a href="${postUrl}">First &lt;note&gt;</a>`);
    expect(home.html).not.toContain("home.liquid");
    expect(home.html).toContain('<footer class="site-footer">Notebook</footer>');

    const single = await visit(server, postUrl);
    expect(single.html).toContain("Published on March 4, 2026");
    expect(single.html).not.toContain("data-cms-mount");

    const about = await visit(server, "/about");
    expect(about.html).toContain("<h1>About</h1>");
    expect(about.html).toMatch(/<h2 id="latest">Latest posts<\/h2>[\s\S]*First &lt;note&gt;/);

    const missing = await visit(server, "/nothing-here");
    expect(missing.status).toBe(404);
    expect(missing.html).toContain("<h1>Page not found</h1>");
  });

  it("takes the island step: the post's link becomes an island", async () => {
    const { site, theme } = themeWith(["island"]);
    expect(await checked(theme)).toContain("Read the imports of 1 script.");
    const server = await boot(site, theme);
    const postUrl = await publishPost(server);
    const single = await visit(server, postUrl);
    expect(single.html).toContain("data-cms-mount");
    expect(single.html).toContain(`<a href="${postUrl}">Link to this post</a>`);
  });

  it("takes the setting step: the footer shows the note once it is written", async () => {
    const { site, theme } = themeWith(["setting"]);
    await checked(theme);
    const server = await boot(site, theme);
    expect((await visit(server, "/")).html).toContain(
      '<footer class="site-footer">Notebook</footer>',
    );
    await server.settings.update({ "theme.settings.starter.footer_note": "Since 2026" }, system);
    expect((await visit(server, "/")).html).toContain(
      '<footer class="site-footer">Since 2026</footer>',
    );
  });
});
