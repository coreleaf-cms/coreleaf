// Helpers for the server's tests; excluded from the build.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { Role } from "@coreleaf/schema";
import { type ErrorBody, ErrorBodySchema, ISSUE_LOCATIONS } from "@coreleaf/sdk";
import { afterEach, vi } from "vitest";
import { createServer, type Server, type ServerOptions } from "./boot.ts";
import { loadConfig } from "./config.ts";
import { writeTestTheme } from "./public/fixture-theme.ts";

export const SECRET = "a-test-secret-with-at-least-32-characters";
export const SITE = "http://localhost:3000";
export const ADMIN = { email: "admin@example.com", password: "correct horse battery" };
export const PASSWORD = "a password for tests";
/** In-process requests have no socket: tests give the client address in a header. */
export const TEST_IP_HEADER = "x-test-ip";

const servers: Server[] = [];
const folders: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A temporary folder, removed after each test. */
export function testFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "cms-test-"));
  folders.push(folder);
  return folder;
}

/**
 * A site whose `cms.config.ts` makes a test theme available and active
 * (`writeTestTheme`): the env of `bootTestServer`.
 */
export function themedSite(templates?: readonly string[], name?: string): Record<string, string> {
  const folder = testFolder();
  const theme = writeTestTheme(join(folder, "theme"), { templates, name });
  const file = join(folder, "cms.config.ts");
  writeFileSync(
    file,
    `export default ${JSON.stringify({ themes: ["./theme"], settings: { "theme.active": theme } })};\n`,
  );
  return { CMS_SITE_DIR: folder };
}

/** A server on a new database with the first admin; closed after each test. */
export async function bootTestServer(
  env: Record<string, string> = {},
  options: Pick<
    ServerOptions,
    | "env"
    | "clientIp"
    | "settings"
    | "logger"
    | "adminDir"
    | "content"
    | "images"
    | "baseThemeDir"
    | "capabilities"
    | "onRendered"
    | "sitemapMaxUrls"
    | "jobPollMs"
    | "watchThemes"
    | "mailTransport"
    | "backupStorage"
    | "backupStartupDelayMs"
  > = {},
): Promise<Server> {
  const folder = mkdtempSync(join(tmpdir(), "cms-server-"));
  folders.push(folder);
  const server = await createServer(
    loadConfig({
      // A site's folder of its own (ADR 0061): never the working directory's
      // data, nor its encryption key file. Its data, cms.config.ts and config
      // folder are the defaults inside it; the paths below start from it.
      CMS_SITE_DIR: folder,
      // A file, not `:memory:`: destructive migrations snapshot it next to itself.
      CMS_DATABASE_URL: "sqlite:cms.db",
      CMS_AUTH_SECRET: SECRET,
      CMS_ADMIN_EMAIL: ADMIN.email,
      CMS_ADMIN_PASSWORD: ADMIN.password,
      CMS_UPLOADS_DIR: "uploads",
      ...env,
    }),
    {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      clientIp: (c) => c.req.header(TEST_IP_HEADER),
      env: {},
      adminDir: null,
      ...options,
    },
  );
  servers.push(server);
  return server;
}

let clients = 0;

export interface ApiResponse<T = unknown> {
  status: number;
  headers: Headers;
  body: T;
}

/** Requests to the API as a browser on the site would send them, with a session or without. */
export class Client {
  readonly userId: string | null;
  private readonly server: Server;
  /** Its cookies, as a browser sends them; `null` without a session. */
  readonly cookie: string | null;

  constructor(server: Server, cookie: string | null = null, userId: string | null = null) {
    this.server = server;
    this.cookie = cookie;
    this.userId = userId;
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<ApiResponse<T>> {
    const init: RequestInit = {
      method,
      headers: {
        origin: SITE,
        ...(this.cookie !== null && { cookie: this.cookie }),
        ...(body !== undefined &&
          !(body instanceof Uint8Array) && { "content-type": "application/json" }),
        ...headers,
      },
    };
    if (body instanceof Uint8Array) init.body = Uint8Array.from(body);
    else if (body !== undefined) init.body = JSON.stringify(body);
    const res = await this.server.app.request(path, init);
    const text = await res.text();
    const type = res.headers.get("content-type") ?? "";
    const parsed = type.includes("application/json") && text !== "" ? JSON.parse(text) : text;
    if (res.status >= 400) expectLocatedIssues(method, path, parsed);
    return { status: res.status, headers: res.headers, body: parsed as T };
  }

  /** A request with the session cookie but no `Origin` header, as a non-browser client sends it. */
  async withoutOrigin(method: string, path: string, body: unknown): Promise<number> {
    const res = await this.server.app.request(path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(this.cookie !== null && { cookie: this.cookie }),
      },
      body: JSON.stringify(body),
    });
    await res.text();
    return res.status;
  }

  get = <T = unknown>(path: string) => this.request<T>("GET", path);
  post = <T = unknown>(path: string, body?: unknown) => this.request<T>("POST", path, body);
  put = <T = unknown>(path: string, body?: unknown) => this.request<T>("PUT", path, body);
  patch = <T = unknown>(path: string, body?: unknown) => this.request<T>("PATCH", path, body);
  delete = <T = unknown>(path: string, body?: unknown) => this.request<T>("DELETE", path, body);
}

/**
 * Every issue the API returns starts with the part of the request it points
 * to (ADR 0017). Checked on every error response of the test client.
 */
/**
 * Changes a definition as the admin does (D1 of phase 2 task 9): plans it
 * with `?dryRun=true`, then applies that plan with `?expectedPlanHash=`. A
 * failed dry run is returned as it is.
 */
export async function changeDefinition<T = unknown>(
  client: Client,
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<ApiResponse<T>> {
  const join = path.includes("?") ? "&" : "?";
  const dry = await client.request<{ planHash?: string }>(
    method,
    `${path}${join}dryRun=true`,
    body,
  );
  if (dry.status >= 300 || dry.body.planHash === undefined) return dry as ApiResponse<T>;
  return client.request<T>(method, `${path}${join}expectedPlanHash=${dry.body.planHash}`, body);
}

export function expectLocatedIssues(method: string, path: string, body: unknown): void {
  const error = ErrorBodySchema.safeParse(body);
  if (!error.success) return;
  for (const issue of error.data.error.issues ?? []) {
    const [location] = issue.path;
    if (!ISSUE_LOCATIONS.some((known) => known === location)) {
      throw new Error(
        `${method} ${path} returned an issue without a location: ${JSON.stringify(issue)}`,
      );
    }
  }
}

/** The error of a response, checked against the API's error shape. */
export function errorOf(res: ApiResponse): ErrorBody["error"] {
  return ErrorBodySchema.parse(res.body).error;
}

/** A client with the session cookies a response set. */
export function clientFrom(server: Server, res: ApiResponse, userId: string | null): Client {
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Client(server, cookie, userId);
}

/** Signs in with an email and a password. */
export async function signIn(server: Server, email: string, password: string): Promise<Client> {
  clients += 1;
  const res = await server.app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: SITE,
      [TEST_IP_HEADER]: `10.1.${Math.floor(clients / 250)}.${clients % 250}`,
    },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) throw new Error(`Sign-in failed: ${res.status} ${await res.text()}`);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const { user } = (await res.json()) as { user: { id: string } };
  return new Client(server, cookie, user.id);
}

/** The first admin, signed in. */
export const signInAdmin = (server: Server) => signIn(server, ADMIN.email, ADMIN.password);

/** A new user with the role, signed in. */
export async function signInAs(server: Server, role: Role, name: string = role): Promise<Client> {
  const email = `${name}-${clients + 1}@example.com`;
  await server.users.create({ name, email, role, password: PASSWORD }, { actor: SYSTEM_ACTOR });
  return signIn(server, email, PASSWORD);
}

export const anonymous = (server: Server) => new Client(server);

/** A solid PNG of `width`×`height`, built by hand (the server does not depend on sharp). */
export function solidPng(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.byteLength);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
