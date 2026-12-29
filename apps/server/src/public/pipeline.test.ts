import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { createTestDatabaseUrl, testDialects } from "@coreleaf/db/testing";
import { BASE_THEME } from "@coreleaf/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import {
  bootTestServer,
  changeDefinition,
  errorOf,
  SITE,
  signInAdmin,
  testFolder,
  themedSite,
} from "../test-helpers.ts";
import { publicContentSecurityPolicy } from "./csp.ts";
import { BREAKING_TITLE, writeTestTheme } from "./fixture-theme.ts";

const system = { actor: SYSTEM_ACTOR };
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

/** The exact policy of a site without islands and without a media origin (ADR 0029). */
const POLICY =
  "default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; frame-src https://player.vimeo.com https://www.youtube-nocookie.com; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'";

async function visit(server: Server, path: string, init: RequestInit = {}) {
  const res = await server.app.request(path, init);
  return { status: res.status, headers: res.headers, html: await res.text() };
}

function expectSecurityHeaders(headers: Headers) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(headers.get(name), name).toBe(value);
  }
}

describe("publicContentSecurityPolicy", () => {
  it("is exactly the policy of ADR 0029", () => {
    expect(publicContentSecurityPolicy({})).toBe(POLICY);
    expect(
      publicContentSecurityPolicy({
        mediaOrigin: "https://cdn.example.com",
        importMapHash: "abc=",
      }),
    ).toContain(
      "script-src 'self' 'sha256-abc='; style-src 'self'; img-src 'self' https://cdn.example.com;",
    );
  });
});

describe.each(testDialects())("the public site on %s", (dialect) => {
  async function boot(templates = ["index", "404", "single", "page", "archive", "taxonomy"]) {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url, ...themedSite(templates) },
      { logger },
    );
    return { server, logger };
  }

  const publish = (server: Server, collection: string, title: string, extra = {}) =>
    server.entries.create(collection, { values: { title }, status: "published", ...extra }, system);

  it("serves an entry and a page with the shell, the policy and the headers", async () => {
    const { server } = await boot();
    await publish(server, "posts", "Hello");
    await publish(server, "pages", "About");

    const post = await visit(server, "/hello");
    expect(post.status).toBe(200);
    expect(post.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(post.headers.get("content-security-policy")).toBe(POLICY);
    expectSecurityHeaders(post.headers);
    expect(post.html).toMatch(/^<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"\/>/);
    expect(post.html).toContain('<main data-template="single"><h1>Hello</h1>');
    // No islands: no script at all.
    expect(post.html).not.toContain("<script");

    const page = await visit(server, "/about");
    expect(page.html).toContain('<main data-template="page"><h1>About</h1>');
  });

  it("answers HEAD with the headers of GET and no body", async () => {
    const { server } = await boot();
    await publish(server, "posts", "Hello");
    const head = await visit(server, "/hello", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.html).toBe("");
    expect(head.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("answers 405 with Allow to any other method", async () => {
    const { server } = await boot();
    await publish(server, "posts", "Hello");
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await visit(server, "/hello", { method, headers: { origin: SITE } });
      expect(res.status, method).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
      expectSecurityHeaders(res.headers);
    }
  });

  it("redirects a trailing slash, keeping the query", async () => {
    const { server } = await boot();
    await publish(server, "pages", "About");
    const res = await visit(server, "/about/?utm_source=x");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe(`${SITE}/about?utm_source=x`);
    expectSecurityHeaders(res.headers);
  });

  it("builds Location on CMS_BASE_URL, never on Host", async () => {
    const { server } = await boot();
    await publish(server, "pages", "About");
    const res = await visit(server, "http://evil.example/about/", {
      headers: { host: "evil.example", "x-forwarded-host": "evil.example" },
    });
    expect(res.headers.get("location")).toBe(`${SITE}/about`);
    const page = await visit(server, "http://evil.example/about", {
      headers: { host: "evil.example" },
    });
    expect(page.html).toContain(`href="${SITE}/"`);
    expect(page.html).not.toContain("evil.example");
  });

  it("paginates listings: 301 for page 1, 404 for invalid or out of range", async () => {
    const { server } = await boot();
    await server.settings.update({ "reading.perPage": 2 }, system);
    for (const [day, title] of ["One", "Two", "Three"].entries()) {
      await publish(server, "posts", title, { publishedAt: `2026-01-0${day + 1}T00:00:00.000Z` });
    }

    const first = await visit(server, "/");
    expect(first.html).toContain("<li>Three</li><li>Two</li>");
    expect(first.html).toContain("Page 1 of 2");
    const second = await visit(server, "/?page=2");
    expect(second.status).toBe(200);
    expect(second.html).toContain("<li>One</li>");

    const one = await visit(server, "/?page=1&utm_source=x");
    expect(one.status).toBe(301);
    expect(one.headers.get("location")).toBe(`${SITE}/?utm_source=x`);
    expect((await visit(server, "/?page=1")).headers.get("location")).toBe(`${SITE}/`);

    for (const page of ["0", "x", "-1", "1.5", "02", "3", "99999999999"]) {
      const res = await visit(server, `/?page=${page}`);
      expect(res.status, page).toBe(404);
      expect(res.html).toContain('data-template="404"');
      expect(res.headers.get("cache-control")).toBe("no-store");
      expectSecurityHeaders(res.headers);
    }
    // On an entry, `page` is ignored.
    expect((await visit(server, "/one?page=x")).status).toBe(200);
  });

  it("serves a term's listing and a collection's archive", async () => {
    const { server } = await boot();
    const admin = await signInAdmin(server);
    const news = await admin.post<{ id: string; slug: string }>(
      "/api/taxonomies/categories/terms",
      { name: "News" },
    );
    await publish(server, "posts", "Tagged", { terms: { categories: [news.body.id] } });
    await publish(server, "posts", "Untagged");
    const term = await visit(server, `/categories/${news.body.slug}`);
    expect(term.status).toBe(200);
    expect(term.html).toContain('<main data-template="taxonomy"><h1>News</h1>');
    expect(term.html).toContain("<li>Tagged</li></ul>");

    const created = await changeDefinition(admin, "POST", "/api/schema/collections", {
      slug: "products",
      labels: { singular: "Product", plural: "Products" },
      fields: [{ name: "title", label: "Title", type: "text", required: true }],
      archive: true,
    });
    expect(created.status).toBe(201);
    await publish(server, "products", "Chair");
    const archive = await visit(server, "/products");
    expect(archive.html).toContain('<main data-template="archive">');
    expect(archive.html).toContain("<li>Chair</li>");
  });

  it("redirects old slugs to the current route", async () => {
    const { server } = await boot();
    const hello = await publish(server, "posts", "Hello");
    await server.entries.update("posts", hello.id, { slug: "hi" }, system);
    await server.entries.update("posts", hello.id, { slug: "greetings" }, system);
    for (const old of ["/hello", "/hi"]) {
      const res = await visit(server, `${old}?ref=x`);
      expect(res.status, old).toBe(301);
      expect(res.headers.get("location")).toBe(`${SITE}/greetings?ref=x`);
    }
    await server.entries.trash("posts", hello.id, system);
    expect((await visit(server, "/hello")).status).toBe(404);
  });

  it("keeps the JSON 404 of the reserved prefixes", async () => {
    const { server } = await boot();
    for (const path of ["/api/nothing", "/media/nothing", "/assets/nothing"]) {
      const res = await visit(server, path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type"), path).toContain("application/json");
    }
  });

  it("falls back to index for every case", async () => {
    const { server } = await boot(["index"]);
    await publish(server, "posts", "Hello");
    expect((await visit(server, "/hello")).html).toContain('data-template="index"');
    const missing = await visit(server, "/nothing");
    expect(missing.status).toBe(404);
    expect(missing.html).toContain('data-template="index"');
  });

  it("answers the core's 500 when a template fails, and keeps the template and the limit", async () => {
    const { server, logger } = await boot();
    await publish(server, "posts", BREAKING_TITLE);
    const res = await visit(server, "/break-the-template");
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toBe(POLICY);
    expectSecurityHeaders(res.headers);
    expect(res.html).toContain("This page could not be shown.");
    expect(res.html).not.toContain("memoryLimit");
    expect(logger.error).toHaveBeenCalledOnce();

    const [error] = server.renderErrors.entries();
    expect(error).toMatchObject({ path: "/break-the-template", template: "single" });
    expect(error?.message).toMatch(
      /^The template "templates\/single" went past the theme's (memoryLimit|renderLimit)/,
    );
  });

  it("uses the base theme by default", async () => {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const server = await bootTestServer({ CMS_DATABASE_URL: database.url });
    await publish(server, "posts", "Hello");
    expect(server.themes.active()?.name).toBe(BASE_THEME);
    const home = await visit(server, "/");
    expect(home.status).toBe(200);
    expect(home.html).toContain('<a href="/hello">Hello</a>');
    expect((await visit(server, "/nothing")).html).toContain("Page not found");
  });

  it("falls back to the base theme, with a notice, when the active one fails", async () => {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const folder = testFolder();
    writeTestTheme(join(folder, "broken"), {
      name: "theme-broken",
      broken: true,
    });
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ themes: ["./broken"], settings: { "theme.active": "theme-broken" } })};\n`,
    );
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url, CMS_SITE_DIR: folder },
      { logger },
    );
    expect(server.themes.active()?.name).toBe(BASE_THEME);
    expect((await visit(server, "/")).status).toBe(200);
    const status = await (await signInAdmin(server)).get<{ notices: { code: string }[] }>(
      "/api/config/status",
    );
    expect(status.body.notices.map((notice) => notice.code)).toEqual(["theme_fallback"]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("uses the base theme"));
  });

  it("answers the core's 503 when not even the base theme loads", async () => {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const base = join(testFolder(), "base");
    writeTestTheme(base, { name: BASE_THEME, broken: true });
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url, NODE_ENV: "production", CMS_BASE_URL: "http://localhost" },
      { baseThemeDir: base },
    );
    expect(server.themes.active()).toBeNull();
    for (const path of ["/", "/nothing", "/about/"]) {
      const res = await visit(server, path);
      expect(res.status, path).toBe(503);
      expect(res.headers.get("retry-after")).toBe("300");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-security-policy")).toBe(POLICY);
      expectSecurityHeaders(res.headers);
      expect(res.html).toContain("This site cannot be shown right now.");
      // In production, no details.
      expect(res.html).not.toContain("a bug of the release");
      expect(res.html).not.toContain("pnpm");
    }
    // The API keeps answering, and says why.
    const status = await (await signInAdmin(server)).get<{ notices: { code: string }[] }>(
      "/api/config/status",
    );
    expect(status.body.notices.map((notice) => notice.code)).toEqual(["theme_unavailable"]);
  });

  it("says in development how to see what is wrong with the base theme, in the log and the 503", async () => {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    // A base theme that cannot load: a template that does not parse.
    const base = join(testFolder(), "base");
    writeTestTheme(base, { name: BASE_THEME, broken: true });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url },
      { baseThemeDir: base, logger },
    );
    const build = "pnpm --filter coreleaf cli check themes/base";
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(build));
    const res = await visit(server, "/");
    expect(res.status).toBe(503);
    expect(res.html).toContain("templates/index.liquid");
    expect(res.html).toContain(build);
  });

  it("switches the theme through the settings, logging who, from and to", async () => {
    const database = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(database.dispose);
    const folder = testFolder();
    writeTestTheme(join(folder, "test"), { name: "theme-test" });
    writeTestTheme(join(folder, "broken"), {
      name: "theme-broken",
      broken: true,
    });
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({ themes: ["./test", "./broken"] })};\n`,
    );
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const server = await bootTestServer(
      { CMS_DATABASE_URL: database.url, CMS_SITE_DIR: folder },
      { logger },
    );
    const admin = await signInAdmin(server);
    const switched = await admin.put("/api/settings", { values: { "theme.active": "theme-test" } });
    expect(switched.status).toBe(200);
    expect(server.themes.active()?.name).toBe("theme-test");
    expect((await visit(server, "/nothing")).html).toContain('data-template="index"');
    expect(logger.info).toHaveBeenCalledWith(
      `Theme changed by user ${admin.userId} from ${BASE_THEME} to theme-test`,
    );
    const refused = await admin.put("/api/settings", {
      values: { "theme.active": "theme-broken" },
    });
    expect(refused.status).toBe(400);
    expect(errorOf(refused).issues?.[0]?.path).toEqual(["body", "values", "theme.active"]);
    expect(server.themes.active()?.name).toBe("theme-test");
  });

  it("imports a theme the site does not have: stored, the base theme used, a notice", async () => {
    const databaseA = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(databaseA.dispose);
    const folder = testFolder();
    writeTestTheme(join(folder, "test"), { name: "theme-test" });
    writeFileSync(join(folder, "cms.config.ts"), `export default { themes: ["./test"] };\n`);
    const a = await bootTestServer({
      CMS_DATABASE_URL: databaseA.url,
      CMS_SITE_DIR: folder,
    });
    const adminA = await signInAdmin(a);
    const switched = await adminA.put<{ notices: string[] }>("/api/settings", {
      values: { "theme.active": "theme-test" },
    });
    expect(switched.body.notices).toEqual([]);
    await adminA.post("/api/config/export");

    const databaseB = await createTestDatabaseUrl(dialect, testFolder());
    disposals.push(databaseB.dispose);
    const b = await bootTestServer({
      CMS_DATABASE_URL: databaseB.url,
      CMS_CONFIG_DIR: a.configDir,
    });
    const adminB = await signInAdmin(b);
    const planned = await adminB.post<{ planHash: string }>("/api/config/import?dryRun=true");
    const imported = await adminB.post<{ status: string; notices: string[] }>(
      `/api/config/import?expectedPlanHash=${planned.body.planHash}`,
    );
    expect(imported.status).toBe(200);
    expect(imported.body.status).toBe("applied");
    expect(imported.body.notices).toEqual([
      'The theme theme-test is not available here: its tokens ("theme.tokens.theme-test") are stored, and used when it is',
      // The bundled forms plugin's secret, made on site A, travels as a reference.
      'The secret setting "plugin.@coreleaf/plugin-forms.webhookSecret" needs the environment variable FORMS_WEBHOOK_SECRET, which is not set here',
      expect.stringContaining("The theme theme-test cannot be used"),
    ]);
    expect(await b.settings.value("theme.active")).toBe("theme-test");
    expect(b.themes.active()?.name).toBe(BASE_THEME);
    expect((await visit(b, "/")).status).toBe(200);
    const status = await adminB.get<{ notices: { code: string }[] }>("/api/config/status");
    expect(status.body.notices.map((notice) => notice.code)).toEqual(["theme_fallback"]);
  });
});
