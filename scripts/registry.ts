// A local npm registry for tests and releases (ADR 0062): it serves CoreLeaf's
// tarballs from a folder, and passes any other request to an upstream
// registry (npm's), unchanged. It listens on 127.0.0.1 only, and accepts no
// publish: it is not a registry anyone uses, only what installs read.
//
//   node scripts/registry.ts <tarball folder> [--port <n>] [--time <ISO date>]
//
// Each version's publish date (`time`) is set by whoever starts it: an old one
// to make the sites' lockfiles, which must hold no package younger than a day
// (pnpm checks every entry again at install), a recent one to test a site
// installing a CoreLeaf published a minute before.
//
// A tarball's URL has npm's form, `<registry>/<name>/-/<basename>-<version>.tgz`:
// pnpm's lockfile then records no URL at all, and npm's records one that
// scripts/packages.ts rewrites to npm's registry. The upstream's metadata has
// its tarball URLs pointed here too: otherwise pnpm would record npm's URL for
// every third-party package, and a site behind a mirror would bypass it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";

export const NPM_REGISTRY = "https://registry.npmjs.org";

export interface RegistryOptions {
  /** The tarballs it serves, absolute paths. */
  readonly tarballs: readonly string[];
  /** Each version's publish date. */
  readonly time: (name: string, version: string) => Date;
  /** Where other packages come from; null serves only the tarballs. */
  readonly upstream: string | null;
  readonly port?: number;
}

export interface Registry {
  /** Its address, ending in "/". */
  readonly url: string;
  close(): Promise<void>;
}

interface Version {
  manifest: Record<string, unknown> & { name: string; version: string };
  bytes: Buffer;
  basename: string;
}

/** The package.json inside a tarball. */
export function tarballManifest(path: string): Version["manifest"] {
  return JSON.parse(
    execFileSync("tar", ["-xzOf", path, "package/package.json"], { encoding: "utf8" }),
  ) as Version["manifest"];
}

/** A package's name in a request path: `@scope/name` comes as `@scope%2fname` from npm. */
export function nameOfPath(path: string): { name: string; tarball: string | null } {
  const parts = decodeURIComponent(path.replace(/^\/+/, "")).split("/");
  const scoped = parts[0]?.startsWith("@") === true;
  const name = scoped ? `${parts[0]}/${parts[1] ?? ""}` : (parts[0] ?? "");
  const rest = parts.slice(scoped ? 2 : 1);
  return { name, tarball: rest[0] === "-" && rest.length === 2 ? (rest[1] ?? null) : null };
}

const compareVersions = (a: string, b: string): number => {
  const parse = (v: string) =>
    v.split(/[.-]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  const [pa, pb] = [parse(a), parse(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const [x, y] = [pa[i], pb[i]];
    if (x === y) continue;
    if (x === undefined) return 1; // 1.0.0 is above 1.0.0-rc
    if (y === undefined) return -1;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
};

export async function startRegistry(options: RegistryOptions): Promise<Registry> {
  const packages = new Map<string, Map<string, Version>>();
  for (const path of options.tarballs) {
    const manifest = tarballManifest(path);
    const basename = manifest.name.split("/").pop() ?? manifest.name;
    const versions = packages.get(manifest.name) ?? new Map<string, Version>();
    versions.set(manifest.version, { manifest, bytes: readFileSync(path), basename });
    packages.set(manifest.name, versions);
  }

  let base = "";
  const packument = (name: string, versions: Map<string, Version>) => {
    const sorted = [...versions.keys()].sort(compareVersions);
    const time: Record<string, string> = {};
    const docs: Record<string, unknown> = {};
    for (const version of sorted) {
      const { manifest, bytes, basename } = versions.get(version) as Version;
      time[version] = options.time(name, version).toISOString();
      docs[version] = {
        ...manifest,
        _id: `${name}@${version}`,
        dist: {
          tarball: `${base}${name}/-/${basename}-${version}.tgz`,
          shasum: createHash("sha1").update(bytes).digest("hex"),
          integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
        },
      };
    }
    const dates = Object.values(time).sort();
    return {
      _id: name,
      name,
      "dist-tags": { latest: sorted.at(-1) },
      versions: docs,
      time: { created: dates[0], modified: dates.at(-1), ...time },
    };
  };

  const upstream = async (request: IncomingMessage, response: ServerResponse) => {
    if (options.upstream === null) return send(response, 404, { error: "Not found" });
    const headers: Record<string, string> = {};
    const accept = request.headers.accept;
    if (accept !== undefined) headers["accept"] = accept;
    const reply = await fetch(`${options.upstream}${request.url ?? "/"}`, { headers });
    let body = Buffer.from(await reply.arrayBuffer());
    const type = reply.headers.get("content-type") ?? "";
    if (type.includes("json"))
      body = Buffer.from(body.toString("utf8").replaceAll(`"${options.upstream}/`, `"${base}`));
    response.writeHead(reply.status, {
      "content-type": reply.headers.get("content-type") ?? "application/octet-stream",
    });
    response.end(body);
  };

  const server = createServer((request, response) => {
    void (async () => {
      if (request.method !== "GET" && request.method !== "HEAD")
        return send(response, 405, { error: "Read only" });
      const path = (request.url ?? "/").split("?")[0] ?? "/";
      const { name, tarball } = nameOfPath(path);
      const versions = packages.get(name);
      if (versions === undefined) return upstream(request, response);
      if (tarball === null) return send(response, 200, packument(name, versions));
      const found = [...versions.values()].find(
        (v) => `${v.basename}-${v.manifest.version}.tgz` === tarball,
      );
      if (found === undefined) return send(response, 404, { error: "Not found" });
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": found.bytes.length,
      });
      response.end(found.bytes);
    })().catch((error: unknown) => {
      if (!response.headersSent)
        send(response, 502, { error: error instanceof Error ? error.message : String(error) });
      else response.destroy();
    });
  });
  await new Promise<void>((done) => server.listen(options.port ?? 0, "127.0.0.1", done));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The registry has no port");
  base = `http://127.0.0.1:${address.port}/`;
  return {
    url: base,
    close: () =>
      new Promise<void>((done, fail) => {
        server.closeAllConnections();
        server.close((error) => (error === undefined ? done() : fail(error)));
      }),
  };
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
  });
  response.end(text);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (flag: string) => {
    const at = args.indexOf(flag);
    return at === -1 ? undefined : args[at + 1];
  };
  const folder = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  if (folder === undefined) {
    console.error(
      "Usage: node scripts/registry.ts <tarball folder> [--port <n>] [--time <ISO date>]",
    );
    process.exit(2);
  }
  const dir = resolve(folder);
  const at = option("--time");
  const date = at === undefined ? new Date() : new Date(at);
  const registry = await startRegistry({
    tarballs: readdirSync(dir)
      .filter((f) => f.endsWith(".tgz"))
      .map((f) => join(dir, f)),
    time: () => date,
    upstream: NPM_REGISTRY,
    port: Number(option("--port") ?? 4873),
  });
  console.log(
    `The registry is at ${registry.url}, every CoreLeaf version dated ${date.toISOString()}.`,
  );
}
