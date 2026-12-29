import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adminContentSecurityPolicy, importMapHashOf } from "./admin.ts";
import { bootTestServer, testFolder } from "./test-helpers.ts";

const INDEX =
  '<!doctype html><html><head><title>Admin</title></head><body><script type="module" src="/admin/assets/index-abc123.js"></script></body></html>';

/** A server whose admin build is a small fixture. */
async function withBuild() {
  const dir = testFolder();
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), INDEX);
  writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log('admin');");
  writeFileSync(join(dir, "assets", "index-abc123.css"), "body{}");
  writeFileSync(join(dir, "secret.txt"), "not an asset");
  return bootTestServer({}, { adminDir: dir });
}

describe("admin", () => {
  it("serves index.html for every client route, without caching it", async () => {
    const server = await withBuild();
    for (const path of ["/admin/", "/admin/sign-in", "/admin/content/posts/42"]) {
      const res = await server.app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      const html = await res.text();
      expect(html.replace(/<meta name="csp-nonce" content="[^"]*">/, "")).toBe(INDEX);
    }
    const bare = await server.app.request("/admin");
    expect(bare.status).toBe(301);
    expect(bare.headers.get("location")).toBe("/admin/");
  });

  it("serves hashed assets with an immutable cache and their type", async () => {
    const server = await withBuild();
    const js = await server.app.request("/admin/assets/index-abc123.js");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(js.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await js.text()).toBe("console.log('admin');");
    const css = await server.app.request("/admin/assets/index-abc123.css");
    expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
  });

  it("answers 404, never index.html, for a missing asset or a path outside the assets", async () => {
    const server = await withBuild();
    for (const path of [
      "/admin/assets/index-old999.js",
      "/admin/assets/..%2Fsecret.txt",
      "/admin/assets/..%2F..%2Fpackage.json",
      "/admin/assets/secret.txt",
    ]) {
      const res = await server.app.request(path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).not.toContain("<!doctype html>");
    }
  });

  it("gives each index.html a new style nonce, the same in the header and in the meta", async () => {
    const server = await withBuild();
    const nonces = [];
    for (let i = 0; i < 2; i++) {
      const res = await server.app.request("/admin/");
      const html = await res.text();
      const meta = html.match(/<head><meta name="csp-nonce" content="([^"]+)">/)?.[1];
      const header = res.headers.get("content-security-policy")?.match(/'nonce-([^']+)'/)?.[1];
      expect(meta).toBeDefined();
      expect(header).toBe(meta);
      // At least 16 random bytes, in base64.
      expect(Buffer.from(meta ?? "", "base64").length).toBeGreaterThanOrEqual(16);
      expect(res.headers.get("content-security-policy")).toBe(
        adminContentSecurityPolicy(undefined, meta),
      );
      nonces.push(meta);
    }
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it("sends the security headers on every admin response", async () => {
    const server = await withBuild();
    for (const path of ["/admin/assets/index-abc123.js", "/admin/assets/nope.js"]) {
      const res = await server.app.request(path);
      expect(res.headers.get("content-security-policy"), path).toBe(adminContentSecurityPolicy());
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
    }
  });

  it("says how to build it when there is no build", async () => {
    const server = await bootTestServer();
    const res = await server.app.request("/admin/");
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("pnpm build");
  });
});

describe("adminContentSecurityPolicy", () => {
  it("allows nothing inline, frames only the embed providers and no framing of the admin", () => {
    const directives = new Map(
      adminContentSecurityPolicy()
        .split("; ")
        .map((d) => {
          const [name = "", ...values] = d.split(" ");
          return [name, values.join(" ")] as const;
        }),
    );
    expect(directives.get("script-src")).toBe("'self'");
    expect(directives.get("style-src")).toBe("'self'");
    expect(adminContentSecurityPolicy(undefined, "abc=")).toContain(
      "style-src 'self' 'nonce-abc='",
    );
    expect(adminContentSecurityPolicy(undefined, "abc=")).toContain("script-src 'self';");
    expect(directives.get("frame-src")).toBe(
      "https://player.vimeo.com https://www.youtube-nocookie.com",
    );
    expect(directives.get("frame-ancestors")).toBe("'none'");
    expect(directives.get("object-src")).toBe("'none'");
  });

  it("allows the import map of index.html by its hash, and no other inline script (ADR 0037)", async () => {
    const map = '{"imports":{"react":"/admin/assets/shared-react-abc.js"}}';
    const dir = testFolder();
    mkdirSync(join(dir, "assets"));
    writeFileSync(
      join(dir, "index.html"),
      INDEX.replace("<head>", `<head><script type="importmap">${map}</script>`),
    );
    const server = await bootTestServer({}, { adminDir: dir });
    const res = await server.app.request("/admin/");
    const hash = createHash("sha256").update(map).digest("base64");
    expect(importMapHashOf(await res.text())).toBe(hash);
    const scripts = res.headers
      .get("content-security-policy")
      ?.split("; ")
      .find((directive) => directive.startsWith("script-src"));
    expect(scripts).toBe(`script-src 'self' 'sha256-${hash}'`);
    // Without an import map, nothing inline at all.
    expect(importMapHashOf(INDEX)).toBeUndefined();
  });

  it("allows images from the media origin when media are served elsewhere", () => {
    expect(adminContentSecurityPolicy("https://cdn.example.com")).toContain(
      "img-src 'self' data: blob: https://cdn.example.com",
    );
  });
});

describe("the media origin of a bucket", () => {
  it("is allowed for images by the admin's policy and the public site's", async () => {
    const folder = testFolder();
    const file = join(folder, "cms.config.ts");
    writeFileSync(
      file,
      `export default ${JSON.stringify({
        media: {
          storage: {
            driver: "s3",
            id: "main",
            endpoint: "https://s3.example.com",
            region: "auto",
            bucket: "site",
            publicBaseUrl: "https://media.example.org/files",
            accessKeyId: { $env: "S3_KEY" },
            secretAccessKey: { $env: "S3_SECRET" },
          },
        },
      })};\n`,
    );
    const server = await bootTestServer(
      { CMS_CONFIG_FILE: file },
      { env: { S3_KEY: "key", S3_SECRET: "secret" } },
    );
    const admin = await server.app.request("/admin/");
    expect(admin.headers.get("content-security-policy")).toContain(
      "img-src 'self' data: blob: https://media.example.org;",
    );
    const site = await server.app.request("/");
    expect(site.headers.get("content-security-policy")).toContain(
      "img-src 'self' https://media.example.org;",
    );
  });
});
