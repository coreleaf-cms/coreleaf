import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPluginFetch, OutgoingRequestError, type ResolvedAddress } from "./plugin-fetch.ts";

/** Names the tests resolve: the server is on loopback, which the default check refuses. */
const DNS: Record<string, readonly ResolvedAddress[]> = {
  "api.example.com": [{ address: "127.0.0.1", family: 4 }],
  "other.example.com": [{ address: "127.0.0.1", family: 4 }],
  "metadata.example.com": [{ address: "169.254.169.254", family: 4 }],
  "mixed.example.com": [
    { address: "127.0.0.1", family: 4 },
    { address: "10.0.0.5", family: 4 },
  ],
  "v6.example.com": [{ address: "::ffff:192.168.0.1", family: 6 }],
};
const resolve = async (host: string) => DNS[host] ?? [];

let server: Server;
let port: number;
const seen: { url: string; method: string; headers: IncomingMessage["headers"]; body: string }[] =
  [];

function handle(request: IncomingMessage, response: ServerResponse) {
  let body = "";
  request.on("data", (chunk) => {
    body += chunk;
  });
  request.on("end", () => {
    seen.push({
      url: request.url ?? "",
      method: request.method ?? "",
      headers: request.headers,
      body,
    });
    const at = (host: string, path: string) => `http://${host}:${port}${path}`;
    switch (request.url) {
      case "/ok":
        response.writeHead(201, { "content-type": "application/json", "x-a": "1" });
        response.end(JSON.stringify({ ok: true, body }));
        return;
      case "/to-ok":
        response.writeHead(302, { location: "/ok" });
        response.end();
        return;
      case "/to-other":
        response.writeHead(303, { location: at("other.example.com", "/ok") });
        response.end();
        return;
      case "/to-metadata":
        response.writeHead(302, { location: at("metadata.example.com", "/latest/meta-data/") });
        response.end();
        return;
      case "/to-literal":
        response.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
        response.end();
        return;
      case "/to-undeclared":
        response.writeHead(302, { location: at("evil.test", "/") });
        response.end();
        return;
      case "/to-file":
        response.writeHead(302, { location: "file:///etc/passwd" });
        response.end();
        return;
      case "/loop":
        response.writeHead(302, { location: "/loop" });
        response.end();
        return;
      case "/big":
        response.writeHead(200);
        response.end("x".repeat(2048));
        return;
      case "/big-stream":
        response.writeHead(200);
        for (let i = 0; i < 4; i += 1) response.write("x".repeat(600));
        response.end();
        return;
      case "/slow":
        setTimeout(() => response.end("late"), 2000);
        return;
      default:
        response.writeHead(404);
        response.end();
    }
  });
}

beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

const testFetch = (
  hosts = [
    "api.example.com",
    "other.example.com",
    "metadata.example.com",
    "mixed.example.com",
    "v6.example.com",
  ],
) =>
  createPluginFetch({
    plugin: "@acme/crm",
    hosts,
    resolve,
    // Loopback stands in for the internet here; every other check is the real one.
    allowAddress: (address) => address === "127.0.0.1",
  });
const url = (host: string, path: string) => `http://${host}:${port}${path}`;
const refused = async (work: Promise<unknown>, code: string, message: RegExp) => {
  const error = await work.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(OutgoingRequestError);
  expect((error as OutgoingRequestError).code).toBe(code);
  expect((error as Error).message).toMatch(message);
};

describe("a plugin's outgoing requests (ADR 0040)", () => {
  it("reaches a declared host and gives a Response", async () => {
    const response = await testFetch()(url("api.example.com", "/ok"), {
      method: "POST",
      headers: { "content-type": "text/plain", Host: "evil.test", Authorization: "Bearer k" },
      body: "hi",
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("x-a")).toBe("1");
    expect(await response.json()).toEqual({ ok: true, body: "hi" });
    // The Host header is the URL's, not the plugin's.
    expect(seen.at(-1)?.headers.host).toBe(`api.example.com:${port}`);
  });

  it("refuses what is not a declared host over http: or https:", async () => {
    const pluginFetch = testFetch(["api.example.com"]);
    await refused(pluginFetch("http://localhost/"), "refused", /may not reach localhost/);
    await refused(
      pluginFetch("http://169.254.169.254/latest/"),
      "refused",
      /may not reach 169\.254\.169\.254/,
    );
    await refused(pluginFetch("http://[::1]/"), "refused", /may not reach \[::1\]/);
    await refused(
      pluginFetch(url("other.example.com", "/ok")),
      "refused",
      /lists api\.example\.com/,
    );
    await refused(pluginFetch("ftp://api.example.com/"), "refused", /Only http: and https:/);
    await refused(pluginFetch("file:///etc/passwd"), "refused", /Only http: and https:/);
    await refused(pluginFetch("http://user:pw@api.example.com/"), "refused", /credentials/);
    await refused(pluginFetch("not a url"), "refused", /Not a URL/);
  });

  it("refuses a declared host that resolves to a private address, by the default check", async () => {
    const pluginFetch = createPluginFetch({
      plugin: "@acme/crm",
      hosts: ["api.example.com"],
      resolve,
    });
    await refused(
      pluginFetch(url("api.example.com", "/ok")),
      "refused",
      /127\.0\.0\.1, which is not a public address/,
    );
    await refused(testFetch()(url("metadata.example.com", "/")), "refused", /169\.254\.169\.254/);
    await refused(testFetch()(url("mixed.example.com", "/ok")), "refused", /10\.0\.0\.5/);
    await refused(testFetch()(url("v6.example.com", "/ok")), "refused", /::ffff:192\.168\.0\.1/);
  });

  it("checks every redirect again", async () => {
    const pluginFetch = testFetch();
    expect(await (await pluginFetch(url("api.example.com", "/to-ok"))).json()).toMatchObject({
      ok: true,
    });
    await refused(
      pluginFetch(url("api.example.com", "/to-metadata")),
      "refused",
      /169\.254\.169\.254/,
    );
    await refused(
      pluginFetch(url("api.example.com", "/to-literal")),
      "refused",
      /may not reach 169\.254\.169\.254/,
    );
    await refused(
      pluginFetch(url("api.example.com", "/to-undeclared")),
      "refused",
      /may not reach evil\.test/,
    );
    await refused(
      pluginFetch(url("api.example.com", "/to-file")),
      "refused",
      /Only http: and https:/,
    );
    await refused(pluginFetch(url("api.example.com", "/loop")), "failed", /More than 5 redirects/);
  });

  it("drops credentials and the body when a redirect changes host or method", async () => {
    await testFetch()(url("api.example.com", "/to-other"), {
      method: "POST",
      headers: { authorization: "Bearer k", cookie: "a=1", "x-keep": "yes" },
      body: "data",
    });
    const last = seen.at(-1);
    expect(last).toMatchObject({ url: "/ok", method: "GET", body: "" });
    expect(last?.headers.authorization).toBeUndefined();
    expect(last?.headers.cookie).toBeUndefined();
    expect(last?.headers["x-keep"]).toBe("yes");
  });

  it("stops at its deadline and at its size limit", async () => {
    const pluginFetch = testFetch();
    await refused(
      pluginFetch(url("api.example.com", "/slow"), { timeoutMs: 100 }),
      "timeout",
      /within 0\.1 s/,
    );
    await refused(
      pluginFetch(url("api.example.com", "/big"), { maxBytes: 1024 }),
      "too_large",
      /over 1024 bytes/,
    );
    await refused(
      pluginFetch(url("api.example.com", "/big-stream"), { maxBytes: 1024 }),
      "too_large",
      /over 1024 bytes/,
    );
    await refused(
      pluginFetch(url("api.example.com", "/ok"), { timeoutMs: 60_000 }),
      "refused",
      /timeoutMs/,
    );
    await refused(
      pluginFetch(url("api.example.com", "/ok"), { maxBytes: 0 }),
      "refused",
      /maxBytes/,
    );
  });
});

describe("a plugin's outgoing requests to the host of a setting (ADR 0034)", () => {
  let value: string | null = "https://api.example.com/hooks/forms?x=1";
  const fromSetting = () =>
    createPluginFetch({
      plugin: "@coreleaf/plugin-forms",
      hosts: {
        setting: "webhookUrl",
        host: () => (value === null ? null : new URL(value).hostname),
      },
      resolve,
    });

  it("reaches only the setting's host, over https: only, read for each request", async () => {
    const pluginFetch = fromSetting();
    await refused(
      pluginFetch("https://other.example.com/"),
      "refused",
      /takes the host of its setting webhookUrl, api\.example\.com/,
    );
    await refused(pluginFetch(url("api.example.com", "/ok")), "refused", /over https: only/);
    value = "https://other.example.com/hook";
    await refused(
      pluginFetch("https://api.example.com/"),
      "refused",
      /takes the host of its setting webhookUrl, other\.example\.com/,
    );
    value = null;
    await refused(pluginFetch("https://api.example.com/"), "refused", /holds no address/);
  });

  it("still refuses a setting's host that resolves to a private address or loopback, when it sends", async () => {
    value = "https://metadata.example.com/hook";
    await refused(
      fromSetting()("https://metadata.example.com/hook"),
      "refused",
      /169\.254\.169\.254, which is not a public address/,
    );
    value = "https://api.example.com/hook";
    await refused(
      fromSetting()("https://api.example.com/hook"),
      "refused",
      /127\.0\.0\.1, which is not a public address/,
    );
  });
});
