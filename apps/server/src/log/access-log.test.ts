import { describe, expect, it } from "vitest";
import { ADMIN, bootTestServer, TEST_IP_HEADER } from "../test-helpers.ts";
import { createLogger } from "./logger.ts";

/** A booted site whose log is captured as JSON lines. */
async function loggedSite(env: Record<string, string> = {}) {
  const lines: string[] = [];
  const logger = createLogger({
    format: "json",
    level: "debug",
    write: (line) => lines.push(line),
  });
  const server = await bootTestServer(env, { logger });
  const requests = () =>
    lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line["msg"] === "request");
  return { server, lines, requests };
}

describe("the access log", () => {
  it("writes method, path without its query, status, duration and a truncated address", async () => {
    const { server, requests } = await loggedSite();
    await server.app.request("/api/health?token=abc123", {
      headers: { [TEST_IP_HEADER]: "203.0.113.77" },
    });
    const [entry] = requests();
    expect(entry).toMatchObject({
      level: "info",
      method: "GET",
      path: "/api/health",
      status: 200,
      ip: "203.0.113.0/24",
    });
    expect(typeof entry?.["ms"]).toBe("number");
    expect(Object.keys(entry ?? {}).sort()).toEqual([
      "ip",
      "level",
      "method",
      "ms",
      "msg",
      "path",
      "status",
      "time",
    ]);
  });

  it("keeps the whole address with CMS_LOG_FULL_IP=1", async () => {
    const { server, requests } = await loggedSite({ CMS_LOG_FULL_IP: "1" });
    await server.app.request("/api/health", { headers: { [TEST_IP_HEADER]: "2001:db8:1:2::7" } });
    expect(requests()[0]?.["ip"]).toBe("2001:db8:1:2::7");
  });

  it("truncates IPv6 to its /48 by default", async () => {
    const { server, requests } = await loggedSite();
    await server.app.request("/api/health", { headers: { [TEST_IP_HEADER]: "2001:db8:1:2::7" } });
    expect(requests()[0]?.["ip"]).toBe("2001:db8:1::/48");
  });

  it("logs /assets and /media only when they fail", async () => {
    const { server, requests } = await loggedSite();
    await server.app.request("/assets/missing.css");
    await server.app.request("/media/missing.jpg");
    expect(requests().map((entry) => [entry["path"], entry["status"], entry["level"]])).toEqual([
      ["/assets/missing.css", 404, "warn"],
      ["/media/missing.jpg", 404, "warn"],
    ]);
  });

  it("never writes a sign-in's body, cookies nor headers", async () => {
    const { server, lines } = await loggedSite();
    const before = lines.length;
    const res = await server.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: ADMIN.email, password: ADMIN.password }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
    await server.app.request("/api/me", { headers: { cookie } });
    const written = lines.slice(before).join("\n");
    expect(written).toContain('"path":"/api/auth/sign-in/email"');
    for (const secret of [ADMIN.password, ADMIN.email, cookie.split("=")[1] ?? "never"]) {
      expect(written).not.toContain(secret);
    }
  });
});
