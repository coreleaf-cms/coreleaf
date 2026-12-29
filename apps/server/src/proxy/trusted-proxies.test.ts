import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Server } from "../boot.ts";
import { bootTestServer } from "../test-helpers.ts";

/**
 * `server.trustedProxies` end to end (ADR 0053), on the install route's rate
 * limit: five wrong tokens per client, then 429. The requests carry a socket,
 * as Node's server gives them, so the real resolver runs.
 */
const folder = mkdtempSync(join(tmpdir(), "cms-proxies-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function configWith(trustedProxies: unknown): string {
  const file = join(folder, `cms.config.${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(
    file,
    `export default { server: { trustedProxies: ${JSON.stringify(trustedProxies)} } };\n`,
  );
  return file;
}

async function siteBehind(trustedProxies: unknown): Promise<{ server: Server; token: string }> {
  const warn = vi.fn();
  const server = await bootTestServer(
    { CMS_ADMIN_EMAIL: "", CMS_ADMIN_PASSWORD: "", CMS_CONFIG_FILE: configWith(trustedProxies) },
    { logger: { info: vi.fn(), warn, error: vi.fn() }, clientIp: undefined },
  );
  const logged = warn.mock.calls.map(([message]) => String(message)).join("\n");
  const token = /\/admin\/install#token=([\w-]+)/.exec(logged)?.[1];
  if (token === undefined) throw new Error(`No setup token in the log: ${logged}`);
  return { server, token };
}

/** An install attempt from `socket`, with the headers a proxy (or a forger) sends. */
function attempt(
  server: Server,
  token: string,
  socket: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const body = JSON.stringify({
    token,
    siteName: "Site",
    locale: "en",
    admin: { name: "Ana", email: "ana@example.com", password: "correct horse battery" },
  });
  return Promise.resolve(
    server.app.fetch(
      new Request("http://localhost/api/install", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost", ...headers },
        body,
      }),
      { incoming: { socket: { remoteAddress: socket, remotePort: 40_000, remoteFamily: "IPv4" } } },
    ),
  );
}

async function failFiveTimes(
  server: Server,
  socket: string,
  headers: (index: number) => Record<string, string>,
): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    expect((await attempt(server, "wrong", socket, headers(index))).status).toBe(403);
  }
}

describe("trusted proxies", () => {
  it("gives two visitors behind the tunnel their own limits", async () => {
    const { server, token } = await siteBehind("tunnel");
    const edge = "127.0.0.1";
    await failFiveTimes(server, edge, () => ({ "cf-connecting-ip": "203.0.113.7" }));
    expect((await attempt(server, token, edge, { "cf-connecting-ip": "203.0.113.7" })).status).toBe(
      429,
    );
    expect((await attempt(server, token, edge, { "cf-connecting-ip": "203.0.113.8" })).status).toBe(
      201,
    );
  });

  it("ignores a forged CF-Connecting-IP from an address that is not loopback", async () => {
    const { server, token } = await siteBehind("tunnel");
    const forger = "198.51.100.9";
    await failFiveTimes(server, forger, (index) => ({
      "cf-connecting-ip": `203.0.113.${index + 20}`,
    }));
    expect(
      (await attempt(server, token, forger, { "cf-connecting-ip": "203.0.113.99" })).status,
    ).toBe(429);
  });

  it("reads the tunnel's header from loopback, and counts IPv6 by its /64", async () => {
    const { server, token } = await siteBehind("tunnel");
    // One subscriber rotating addresses inside its /64 is one client.
    await failFiveTimes(server, "127.0.0.1", (index) => ({
      "cf-connecting-ip": `2001:db8:1:2::${index + 1}`,
    }));
    expect(
      (await attempt(server, token, "127.0.0.1", { "cf-connecting-ip": "2001:db8:1:2::ff" }))
        .status,
    ).toBe(429);
    expect(
      (await attempt(server, token, "127.0.0.1", { "cf-connecting-ip": "2001:db8:1:3::1" })).status,
    ).toBe(201);
  });

  it("reads X-Forwarded-For from the right behind the site's own proxies", async () => {
    const { server, token } = await siteBehind(["10.0.0.0/8"]);
    // The client forges the leftmost hop each time; the proxy appends the real one.
    await failFiveTimes(server, "10.0.0.2", (index) => ({
      "x-forwarded-for": `1.2.3.${index}, 203.0.113.7`,
    }));
    expect(
      (await attempt(server, token, "10.0.0.2", { "x-forwarded-for": "9.9.9.9, 203.0.113.7" }))
        .status,
    ).toBe(429);
  });

  it('refuses to start with "tunnel" on an address that is not loopback', async () => {
    await expect(
      bootTestServer(
        { HOST: "0.0.0.0", CMS_CONFIG_FILE: configWith("tunnel") },
        { clientIp: undefined },
      ),
    ).rejects.toThrow(/HOST is "0\.0\.0\.0".*Unset HOST/s);
  });

  it('listens on 127.0.0.1 with "tunnel" when HOST is not set', async () => {
    const server = await bootTestServer({ CMS_CONFIG_FILE: configWith("tunnel") });
    expect(server.host).toBe("127.0.0.1");
  });
});
