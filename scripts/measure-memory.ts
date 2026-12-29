/**
 * Measures the server's resident memory (RSS) as it runs in production: at
 * rest, serving pages, taking image uploads, and making a scheduled backup
 * while it serves pages (ADR 0060). It starts the built server
 * (`apps/server/dist/main.js`, so run `pnpm build` first) on a new SQLite
 * site in a temporary folder, with the heap limit the systemd unit sets, and
 * prints one line per phase.
 *
 *   node scripts/measure-memory.ts [--heap 384] [--pages 30] [--requests 2000] [--images 12]
 *
 * RSS is read with `ps`, every 100 ms, on Linux and macOS.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = join(root, "apps/server");

const { values: args } = parseArgs({
  options: {
    heap: { type: "string", default: "384" },
    pages: { type: "string", default: "30" },
    requests: { type: "string", default: "2000" },
    images: { type: "string", default: "12" },
    port: { type: "string", default: "3199" },
  },
});

const PORT = Number(args.port);
const BASE = `http://localhost:${PORT}`;
const ADMIN = { email: "memory@example.com", password: randomBytes(12).toString("hex") };

const rssMiB = (pid: number): number =>
  Number(
    execFileSync("ps", ["-o", "rss=", "-p", String(pid)])
      .toString()
      .trim(),
  ) / 1024;

/** Runs `work` while sampling RSS; returns the highest and the last reading. */
async function phase(
  pid: number,
  work: () => Promise<void>,
): Promise<{ peak: number; end: number }> {
  let peak = rssMiB(pid);
  const timer = setInterval(() => {
    peak = Math.max(peak, rssMiB(pid));
  }, 100);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  const end = rssMiB(pid);
  return { peak: Math.max(peak, end), end };
}

/** The server exited, or was killed by a signal (an abort when it runs out of memory). */
const stopped = (): boolean => child.exitCode !== null || child.signalCode !== null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function api(cookie: string, path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), cookie, origin: BASE },
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

/** A photo-sized JPEG of noise: what compresses worst and decodes biggest. */
async function photo(width: number, height: number): Promise<Buffer> {
  const sharp = createRequire(join(root, "packages/core/package.json"))(
    "sharp",
  ) as typeof import("sharp").default;
  return sharp({
    create: { width, height, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 40 } },
  })
    .jpeg({ quality: 85 })
    .toBuffer();
}

/**
 * A bucket that only counts: what a backup's upload needs (PUT, HEAD,
 * DELETE), path-style, with any credentials. The bytes are not kept.
 */
const sizes = new Map<string, number>();
const bucket = createServer((request, response) => {
  const key = request.url ?? "/";
  if (request.method === "PUT") {
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
    });
    request.on("end", () => {
      sizes.set(key, size);
      response.writeHead(200).end();
    });
    return;
  }
  if (request.method === "HEAD") {
    const size = sizes.get(key);
    response
      .writeHead(
        size === undefined ? 404 : 200,
        size === undefined ? {} : { "content-length": size },
      )
      .end();
    return;
  }
  if (request.method === "DELETE") sizes.delete(key);
  response.writeHead(204).end();
});
await new Promise<void>((resolve) => bucket.listen(0, "127.0.0.1", resolve));
const bucketPort = (bucket.address() as AddressInfo).port;

const folder = mkdtempSync(join(tmpdir(), "cms-memory-"));
// A site of its own: never the cms.config.ts a deployment installed next to the server.
const config = join(folder, "cms.config.ts");
writeFileSync(
  config,
  `export default ${JSON.stringify({
    backups: {
      storage: {
        driver: "s3",
        id: "memory",
        endpoint: `http://127.0.0.1:${bucketPort}`,
        region: "auto",
        bucket: "backups",
        forcePathStyle: true,
        accessKeyId: { $env: "CMS_BACKUP_KEY" },
        secretAccessKey: { $env: "CMS_BACKUP_SECRET" },
      },
    },
  })};\n`,
);
const child = spawn(process.execPath, [`--max-old-space-size=${args.heap}`, "dist/main.js"], {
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
    CMS_BACKUP_KEY: "memory",
    CMS_BACKUP_SECRET: "memory",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
const pid = child.pid;
if (pid === undefined) throw new Error("The server did not start");

try {
  await waitHealthy();
  await sleep(3000);
  const rest = rssMiB(pid);

  const cookie = await signIn();
  const paths: string[] = [];
  for (let i = 0; i < Number(args.pages); i++) {
    const slug = `page-${i}`;
    await api(cookie, "/api/collections/pages/entries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug, status: "published", values: { title: `Page ${i}` } }),
    });
    paths.push(`/${slug}`);
  }
  const serving = await phase(pid, async () => {
    const all = ["/", ...paths];
    for (let i = 0; i < Number(args.requests); i += 8) {
      await Promise.all(
        all
          .slice(0, 8)
          .map((_, j) => fetch(`${BASE}${all[(i + j) % all.length]}`).then((r) => r.arrayBuffer())),
      );
    }
  });

  const bytes = await photo(4000, 3000);
  const uploading = await phase(pid, async () => {
    // Four at a time, as a person dropping a folder of photos.
    for (let i = 0; i < Number(args.images); i += 4) {
      await Promise.all(
        [0, 1, 2, 3].map((j) =>
          api(cookie, `/api/media?filename=photo-${i + j}.jpg`, {
            method: "POST",
            headers: { "content-type": "image/jpeg" },
            body: new Uint8Array(bytes),
          }),
        ),
      );
    }
  });
  await sleep(5000);
  const after = rssMiB(pid);

  // A backup of everything above, while pages are served: the slowest page shows a stall.
  let slowest = 0;
  let served = 0;
  const backingUp = await phase(pid, async () => {
    await api(cookie, "/api/system/backups/run", { method: "POST" });
    const all = ["/", ...paths];
    for (;;) {
      const status = (await api(cookie, "/api/system/backups", { method: "GET" })) as {
        running: boolean;
        lastError: string | null;
      };
      if (!status.running) {
        if (status.lastError !== null) throw new Error(`The backup failed: ${status.lastError}`);
        break;
      }
      const start = performance.now();
      await fetch(`${BASE}${all[served % all.length]}`).then((r) => r.arrayBuffer());
      slowest = Math.max(slowest, performance.now() - start);
      served += 1;
    }
  });
  const backupBytes = [...sizes.values()].reduce((sum, size) => sum + size, 0);

  const mb = (n: number) => `${Math.round(n)} MiB`;
  console.log(
    `Heap limit: ${args.heap} MiB (--max-old-space-size); Node ${process.version}; ${process.platform}`,
  );
  console.log(`At rest, after start:        ${mb(rest)}`);
  console.log(
    `Serving pages (${args.requests} requests, ${args.pages} pages): peak ${mb(serving.peak)}, then ${mb(serving.end)}`,
  );
  console.log(
    `Uploading images (${args.images} of 4000×3000, ${Math.round(bytes.length / 1024)} KiB each, 4 at a time): peak ${mb(uploading.peak)}, then ${mb(uploading.end)}`,
  );
  console.log(`At rest, 5 s later:          ${mb(after)}`);
  console.log(
    `Backing up (${Math.round(backupBytes / 1024 / 1024)} MiB archive) while serving: peak ${mb(backingUp.peak)}, then ${mb(backingUp.end)}; ${served} pages served meanwhile, the slowest in ${Math.round(slowest)} ms`,
  );
} finally {
  if (!stopped()) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
  rmSync(folder, { recursive: true, force: true });
  bucket.close();
}
