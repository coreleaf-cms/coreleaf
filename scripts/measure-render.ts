/**
 * Measures how long the base theme takes to answer a page without the page
 * cache, as it runs in production: the built server (`apps/server/dist/main.js`,
 * so run `pnpm build` first) on a new SQLite site in a temporary folder, its
 * page cache off. It writes posts with categories, tags and a body, pages and
 * a header menu, then asks each kind of page one request at a time and prints
 * the 50th, 95th and 99th percentiles and the slowest, in milliseconds.
 *
 *   node scripts/measure-render.ts [--requests 300] [--posts 30]
 *
 * A response's time holds the render and more (the route, the queries, the
 * HTML document): an upper bound of the time `renderLimit` bounds (ADR 0058).
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = join(root, "apps/server");

const { values: args } = parseArgs({
  options: {
    requests: { type: "string", default: "300" },
    posts: { type: "string", default: "30" },
    port: { type: "string", default: "3198" },
  },
});

const PORT = Number(args.port);
const BASE = `http://localhost:${PORT}`;
const ADMIN = { email: "render@example.com", password: randomBytes(12).toString("hex") };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The server exited, or was killed by a signal. */
const stopped = (): boolean => child.exitCode !== null || child.signalCode !== null;

async function waitHealthy(): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (stopped()) {
      throw new Error(
        `The server stopped (${child.exitCode ?? child.signalCode}) before it answered /api/health`,
      );
    }
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error("The server did not answer /api/health in 30 s");
}

async function signIn(): Promise<string> {
  const response = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify(ADMIN),
  });
  if (!response.ok) throw new Error(`Sign-in: ${response.status} ${await response.text()}`);
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

async function api<T>(cookie: string, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie, origin: BASE },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

/** A body of `paragraphs` paragraphs, a heading and a list: what a post holds. */
function body(paragraphs: number): unknown {
  const text = (value: string) => ({ type: "text", text: value });
  const words =
    "The light came over the hill and every window of the town turned gold for a minute.";
  return {
    type: "doc",
    version: 1,
    content: [
      { type: "heading", attrs: { level: 2 }, content: [text("A heading")] },
      ...Array.from({ length: paragraphs }, () => ({ type: "paragraph", content: [text(words)] })),
      {
        type: "bulletList",
        content: ["One", "Two", "Three"].map((item) => ({
          type: "listItem",
          content: [{ type: "paragraph", content: [text(item)] }],
        })),
      },
    ],
  };
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

const folder = mkdtempSync(join(tmpdir(), "cms-render-"));
// A site of its own, its page cache off: every request renders.
const config = join(folder, "cms.config.ts");
writeFileSync(config, "export default { cache: { maxBytes: 0 } };\n");
const child = spawn(process.execPath, ["--max-old-space-size=384", "dist/main.js"], {
  cwd: server,
  env: {
    PATH: process.env["PATH"] ?? "",
    NODE_ENV: "production",
    PORT: String(PORT),
    CMS_BASE_URL: BASE,
    CMS_SITE_DIR: folder,
    CMS_DATA_DIR: join(folder, "data"),
    CMS_DATABASE_URL: `sqlite:${join(folder, "data/cms.db")}`,
    CMS_CONFIG_FILE: config,
    CMS_CONFIG_DIR: join(folder, "config"),
    CMS_AUTH_SECRET: randomBytes(32).toString("hex"),
    CMS_ADMIN_EMAIL: ADMIN.email,
    CMS_ADMIN_PASSWORD: ADMIN.password,
    CMS_LOG_LEVEL: "warn",
  },
  stdio: ["ignore", "ignore", "inherit"],
});

try {
  await waitHealthy();
  const cookie = await signIn();

  const categories = await Promise.all(
    ["News", "Travel", "Notes"].map((name) =>
      api<{ id: string; slug: string }>(cookie, "POST", "/api/taxonomies/categories/terms", {
        name,
      }),
    ),
  );
  const tags = await Promise.all(
    ["dusk", "sea", "city", "rain"].map((name) =>
      api<{ id: string }>(cookie, "POST", "/api/taxonomies/tags/terms", { name }),
    ),
  );
  let post = "";
  for (let i = 0; i < Number(args.posts); i++) {
    const created = await api<{ route: { path: string } | null }>(
      cookie,
      "POST",
      "/api/collections/posts/entries",
      {
        slug: `post-${i}`,
        status: "published",
        values: { title: `Post ${i}`, excerpt: `What post ${i} is about.`, body: body(12) },
        terms: {
          categories: [categories[i % categories.length]?.id],
          tags: [tags[i % tags.length]?.id, tags[(i + 1) % tags.length]?.id],
        },
      },
    );
    post = created.route?.path ?? post;
  }
  const pages: { id: string; route: { path: string } | null }[] = [];
  for (let i = 0; i < 5; i++) {
    pages.push(
      await api(cookie, "POST", "/api/collections/pages/entries", {
        slug: `page-${i}`,
        status: "published",
        values: { title: `Page ${i}`, body: body(8) },
      }),
    );
  }
  const menu = await api<{ id: string }>(cookie, "POST", "/api/menus", {
    name: "Main",
    items: pages.map((page, i) => ({
      key: `p${i}`,
      target: { kind: "entry", entryId: page.id },
    })),
  });
  await api(cookie, "PUT", "/api/menu-locations", { assignments: { header: menu.id } });

  const kinds: [string, string][] = [
    ["Posts' index (10 posts)", "/"],
    ["Posts' index, page 2", "/?page=2"],
    ["A post", post],
    ["A page", pages[0]?.route?.path ?? "/page-0"],
    ["A category's archive", `/categories/${categories[0]?.slug}`],
    ["Not found", "/no-such-page"],
  ];
  const requests = Number(args.requests);
  console.log(
    `Node ${process.version}; ${process.platform}; page cache off; ${requests} requests each, one at a time; ms`,
  );
  console.log("Page                         p50     p95     p99     max");
  let worst = 0;
  for (const [name, path] of kinds) {
    // The first requests warm the engine's parsed templates and the JIT.
    for (let i = 0; i < 20; i++) await (await fetch(`${BASE}${path}`)).arrayBuffer();
    const times: number[] = [];
    for (let i = 0; i < requests; i++) {
      const start = performance.now();
      const response = await fetch(`${BASE}${path}`);
      await response.arrayBuffer();
      times.push(performance.now() - start);
      if (response.status !== 200 && response.status !== 404) {
        throw new Error(`${path}: ${response.status}`);
      }
    }
    times.sort((a, b) => a - b);
    worst = Math.max(worst, percentile(times, 99));
    const cell = (n: number) => n.toFixed(1).padStart(8);
    console.log(
      `${name.padEnd(28)}${cell(percentile(times, 50))}${cell(percentile(times, 95))}${cell(percentile(times, 99))}${cell(times.at(-1) ?? 0)}`,
    );
  }
  console.log(`Slowest p99: ${worst.toFixed(1)} ms`);
} finally {
  if (!stopped()) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
  rmSync(folder, { recursive: true, force: true });
}
