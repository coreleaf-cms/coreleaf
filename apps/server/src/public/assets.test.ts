import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTestDatabaseUrl } from "@coreleaf/db/testing";
import { BASE_THEME } from "@coreleaf/schema";
import { fieldErrors } from "@coreleaf/sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer, errorOf, signInAdmin, testFolder } from "../test-helpers.ts";
import { ASSET_HEADERS, SVG_POLICY } from "./assets.ts";
import { writeTestTheme } from "./fixture-theme.ts";

const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
});

const THEME = "theme-assets";
const WOFF2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1, 2, 3]);

const ASSETS_THEME = {
  name: THEME,
  manifest: {
    assets: [
      { path: "./styles/site.css" },
      { path: "./styles/gallery.css", uses: { blocks: ["gallery"] } },
      { path: "./images/logo.svg" },
      { path: "./fonts/inter.woff2" },
    ],
    tokens: {
      colors: { primary: "#112233" },
      spacing: { gap: "1rem" },
      typography: { body: { font: "inter", weight: 400 } },
    },
    fonts: {
      inter: {
        kind: "self-hosted",
        label: "Inter",
        family: "Inter",
        faces: [{ path: "./fonts/inter.woff2", weight: 400 }],
        fallback: ["sans-serif"],
      },
    },
  },
  files: {
    "styles/site.css": "body{color:var(--color-primary)}",
    "styles/gallery.css": ".gallery{}",
    "images/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
    "fonts/inter.woff2": WOFF2,
    "notes.txt": "not listed",
  },
};

/** A site with a theme that has styles, an image, a font and tokens, active but not locked. */
async function boot() {
  const folder = testFolder();
  writeTestTheme(join(folder, "theme"), ASSETS_THEME);
  writeFileSync(join(folder, "cms.config.ts"), `export default { themes: ["./theme"] };\n`);
  const server = await bootTestServer({ CMS_SITE_DIR: folder });
  const admin = await signInAdmin(server);
  await admin.put("/api/settings", { values: { "theme.active": THEME } });
  return { server, admin };
}

async function get(server: Server, path: string, method = "GET") {
  const res = await server.app.request(path, { method });
  return {
    status: res.status,
    headers: res.headers,
    body: new Uint8Array(await res.arrayBuffer()),
  };
}

const text = (body: Uint8Array) => new TextDecoder().decode(body);

async function stylesheetsOf(server: Server): Promise<string[]> {
  const html = await (await server.app.request("/")).text();
  return [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
    (match) => match[1] ?? "",
  );
}

function expectAssetHeaders(headers: Headers, type: string) {
  expect(headers.get("content-type")).toBe(type);
  for (const [name, value] of Object.entries(ASSET_HEADERS)) expect(headers.get(name)).toBe(value);
}

describe("the public site's files", () => {
  it("links the tokens' stylesheet first, then the theme's global styles, not a block's", async () => {
    const { server } = await boot();
    const hash = server.themes.active()?.assets.hash ?? "";
    const [tokens, ...styles] = await stylesheetsOf(server);
    expect(tokens).toMatch(/^\/assets\/site\/tokens\.[0-9a-f]{16}\.css$/);
    expect(styles).toEqual([`/assets/theme/${THEME}/${hash}/styles/site.css`]);
  });

  it("serves the theme's listed files with their type, an immutable cache and nosniff", async () => {
    const { server } = await boot();
    const base = `/assets/theme/${THEME}/${server.themes.active()?.assets.hash}`;
    const css = await get(server, `${base}/styles/site.css`);
    expect(css.status).toBe(200);
    expectAssetHeaders(css.headers, "text/css; charset=utf-8");
    expect(text(css.body)).toBe("body{color:var(--color-primary)}");
    const font = await get(server, `${base}/fonts/inter.woff2`);
    expectAssetHeaders(font.headers, "font/woff2");
    expect(font.body).toEqual(WOFF2);
    const head = await get(server, `${base}/styles/site.css`, "HEAD");
    expect(head.status).toBe(200);
    expectAssetHeaders(head.headers, "text/css; charset=utf-8");
    expect(head.body.byteLength).toBe(0);
  });

  it("serves an SVG with a policy that runs nothing", async () => {
    const { server } = await boot();
    const svg = await get(
      server,
      `/assets/theme/${THEME}/${server.themes.active()?.assets.hash}/images/logo.svg`,
    );
    expect(svg.status).toBe(200);
    expectAssetHeaders(svg.headers, "image/svg+xml");
    expect(svg.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    expect(SVG_POLICY).toBe(svg.headers.get("content-security-policy"));
  });

  it("answers 404 for anything the map does not hold, never reading a path from the URL", async () => {
    const { server } = await boot();
    const base = `/assets/theme/${THEME}/${server.themes.active()?.assets.hash}`;
    for (const path of [
      `${base}/theme.js`,
      `${base}/package.json`,
      `${base}/notes.txt`,
      `${base}/styles/../package.json`,
      `${base}/styles/%2e%2e/package.json`,
      `${base}/styles%2fsite.css`,
      `${base}/STYLES/site.css`,
      `/assets/theme/${THEME}/0000000000000000/styles/site.css`,
      "/assets/site/tokens.0000000000000000.css",
      "/assets/site/tokens.css",
      "/assets/../package.json",
      "/assets/theme/",
    ]) {
      const res = await get(server, path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("cache-control"), path).toBe("no-store");
      expect(res.headers.get("x-content-type-options"), path).toBe("nosniff");
    }
  });

  it("writes the tokens and the font faces, with a URL the core built", async () => {
    const { server } = await boot();
    const hash = server.themes.active()?.assets.hash;
    const [tokens = ""] = await stylesheetsOf(server);
    const css = await get(server, tokens);
    expectAssetHeaders(css.headers, "text/css; charset=utf-8");
    const sheet = text(css.body);
    expect(sheet).toContain(
      `@font-face{font-family:"Inter";src:url("/assets/theme/${THEME}/${hash}/fonts/inter.woff2") format("woff2");font-weight:400;font-style:normal;font-display:swap}`,
    );
    expect(sheet).toContain("--color-primary:#112233");
    expect(sheet).toContain("--space-gap:1rem");
  });

  it("changes the stylesheet's URL when a token changes, and refuses values outside the grammar", async () => {
    const { server, admin } = await boot();
    const key = `theme.tokens.${THEME}`;
    const [before = ""] = await stylesheetsOf(server);
    const changed = await admin.put("/api/settings", {
      values: { [key]: { colors: { primary: "oklch(60% 0.1 250)" } } },
    });
    expect(changed.status).toBe(200);
    const [after = ""] = await stylesheetsOf(server);
    expect(after).not.toBe(before);
    expect(text((await get(server, after)).body)).toContain("--color-primary:oklch(60% 0.1 250)");
    // A page still cached with the previous URL keeps its stylesheet.
    expect((await get(server, before)).status).toBe(200);

    for (const [value, path] of [
      [{ colors: { primary: "red;}body{display:none" } }, ["colors", "primary"]],
      [{ colors: { primary: "url(https://tracker.example/x)" } }, ["colors", "primary"]],
      [{ colors: { accent: "#fff" } }, ["colors"]],
      [{ typography: { body: { font: "roboto" } } }, ["typography", "body", "font"]],
    ] as const) {
      const refused = await admin.put("/api/settings", { values: { [key]: value } });
      expect(refused.status, JSON.stringify(value)).toBe(400);
      expect(errorOf(refused).issues?.[0]?.path).toEqual(["body", "values", key, ...path]);
    }
    expect(await stylesheetsOf(server)).toContain(after);
  });

  it("keeps each theme's tokens when switching, and serves only the active theme's files", async () => {
    const { server, admin } = await boot();
    const key = `theme.tokens.${THEME}`;
    await admin.put("/api/settings", { values: { [key]: { colors: { primary: "#abcdef" } } } });
    const css = `/assets/theme/${THEME}/${server.themes.active()?.assets.hash}/styles/site.css`;
    await admin.put("/api/settings", { values: { "theme.active": BASE_THEME } });
    expect((await get(server, css)).status).toBe(404);
    await admin.put("/api/settings", { values: { "theme.active": THEME } });
    expect((await get(server, css)).status).toBe(200);
    const [tokens = ""] = await stylesheetsOf(server);
    expect(text((await get(server, tokens)).body)).toContain("--color-primary:#abcdef");
  });

  it("keeps the overrides a new version of the theme still accepts, one token at a time", async () => {
    const database = await createTestDatabaseUrl("sqlite", testFolder());
    disposals.push(database.dispose);
    const folder = testFolder();
    const site = (colors: Record<string, string>) => {
      writeTestTheme(join(folder, "theme"), {
        ...ASSETS_THEME,
        manifest: { ...ASSETS_THEME.manifest, tokens: { colors } },
      });
      writeFileSync(join(folder, "cms.config.ts"), `export default { themes: ["./theme"] };\n`);
      return bootTestServer({
        CMS_DATABASE_URL: database.url,
        CMS_SITE_DIR: folder,
      });
    };
    const key = `theme.tokens.${THEME}`;
    const before = await site({ primary: "#000000", text: "#000000", accent: "#000000" });
    const admin = await signInAdmin(before);
    await admin.put("/api/settings", { values: { "theme.active": THEME } });
    const changed = await admin.put("/api/settings", {
      values: { [key]: { colors: { primary: "#111111", text: "#222222", accent: "#333333" } } },
    });
    expect(changed.status).toBe(200);

    // The theme's next version drops `accent`: the two others stay in the stylesheet.
    const after = await site({ primary: "#000000", text: "#000000" });
    const [tokens = ""] = await stylesheetsOf(after);
    const sheet = text((await get(after, tokens)).body);
    expect(sheet).toContain("--color-primary:#111111");
    expect(sheet).toContain("--color-text:#222222");
    expect(sheet).not.toContain("--color-accent");
    // Still stored: nothing was lost.
    expect(await after.settings.value(key)).toEqual({
      colors: { primary: "#111111", text: "#222222", accent: "#333333" },
    });
  });

  it("reports a token's error at its field when the theme's name has a dot", async () => {
    const folder = testFolder();
    const name = "@acme/theme.dusk";
    writeTestTheme(join(folder, "theme"), { ...ASSETS_THEME, name });
    writeFileSync(join(folder, "cms.config.ts"), `export default { themes: ["./theme"] };\n`);
    const server = await bootTestServer({ CMS_SITE_DIR: folder });
    const admin = await signInAdmin(server);
    const key = `theme.tokens.${name}`;
    const refused = await admin.put("/api/settings", {
      values: { [key]: { colors: { primary: "red;}" } } },
    });
    expect(refused.status).toBe(400);
    // The key is one segment of the path: never split at its dots.
    const path = errorOf(refused).issues?.[0]?.path;
    expect(path).toEqual(["body", "values", key, "colors", "primary"]);
    expect(fieldErrors(errorOf(refused).issues ?? []).fields).toEqual({
      [`values.${key}.colors.primary`]: [
        expect.objectContaining({ message: expect.stringContaining("Invalid color") }),
      ],
    });
    const saved = await admin.put("/api/settings", {
      values: { [key]: { colors: { primary: "#abcdef" } } },
    });
    expect(saved.status).toBe(200);
  });
});
