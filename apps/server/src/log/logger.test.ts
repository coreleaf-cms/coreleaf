import { describe, expect, it } from "vitest";
import { createLogger, logAddress, REDACTED, redact } from "./logger.ts";

function capture(level?: "debug" | "info" | "warn" | "error", format: "json" | "text" = "json") {
  const lines: string[] = [];
  const logger = createLogger({
    level,
    format,
    write: (line) => lines.push(line),
    now: () => new Date("2026-12-21T10:00:00.000Z"),
  });
  return {
    logger,
    lines,
    parsed: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

describe("createLogger", () => {
  it("writes one JSON object per line, with time, level and message", () => {
    const { logger, parsed } = capture();
    logger.info("Started", { port: 3000 });
    expect(parsed()).toEqual([
      { time: "2026-12-21T10:00:00.000Z", level: "info", msg: "Started", details: { port: 3000 } },
    ]);
  });

  it("writes a readable line in development", () => {
    const { logger, lines } = capture("info", "text");
    logger.warn("Disk almost full", { free: "1 GB" });
    expect(lines).toEqual(['WARN  Disk almost full {"details":{"free":"1 GB"}}']);
  });

  it("drops what is below its level", () => {
    const { logger, parsed } = capture("warn");
    logger.debug("noise");
    logger.info("noise");
    logger.warn("kept");
    logger.error("kept too", new Error("boom"));
    expect(parsed().map((line) => line["level"])).toEqual(["warn", "error"]);
  });

  it("never writes cookies, Authorization, secrets, passwords nor bodies", () => {
    const { logger, lines } = capture("debug");
    const event = {
      headers: new Headers({
        cookie: "cms.session_token=abc123",
        authorization: "Bearer eyJhbGciOi.secret.sig",
        "user-agent": "curl",
      }),
      password: "correct horse battery",
      newPassword: "another one",
      apiKey: "sk-live-1",
      webhookSecret: "whsec_1",
      sessionToken: "tok_1",
      body: { email: "ana@example.com", password: "x" },
      payload: "raw form data",
      nested: [{ "set-cookie": "a=b", clientSecret: "c" }],
    };
    logger.info("An event", event);
    logger.error(
      "Failed with token=abc123 and Bearer xyz.789",
      new Error("password=hunter2 rejected"),
    );
    const written = lines.join("\n");
    for (const secret of [
      "abc123",
      "eyJhbGciOi",
      "correct horse",
      "another one",
      "sk-live-1",
      "whsec_1",
      "tok_1",
      "ana@example.com",
      "raw form data",
      "a=b",
      "hunter2",
      "xyz.789",
    ]) {
      expect(written).not.toContain(secret);
    }
    expect(written).toContain(REDACTED);
    expect(written).toContain("curl");
  });

  it("logs errors with their name and message", () => {
    const { logger, parsed } = capture();
    logger.error("Job failed", new TypeError("bad input"));
    expect(parsed()[0]).toMatchObject({
      level: "error",
      msg: "Job failed",
      error: { name: "TypeError", message: "bad input" },
    });
  });

  it("logs a request at a level by its status", () => {
    const { logger, parsed } = capture();
    for (const status of [200, 404, 503]) {
      logger.request({ method: "GET", path: "/blog", status, ms: 12, ip: "203.0.113.0/24" });
    }
    expect(parsed().map(({ level, status }) => [level, status])).toEqual([
      ["info", 200],
      ["warn", 404],
      ["error", 503],
    ]);
    expect(parsed()[0]).toEqual({
      time: "2026-12-21T10:00:00.000Z",
      level: "info",
      msg: "request",
      method: "GET",
      path: "/blog",
      status: 200,
      ms: 12,
      ip: "203.0.113.0/24",
    });
  });
});

describe("redact", () => {
  it("cuts cycles", () => {
    const loop: Record<string, unknown> = { name: "a" };
    loop["self"] = loop;
    expect(redact(loop)).toEqual({ name: "a", self: "[circular]" });
  });
});

describe("logAddress", () => {
  it("truncates IPv4 to its /24 and IPv6 to its /48", () => {
    expect(logAddress("203.0.113.77")).toBe("203.0.113.0/24");
    expect(logAddress("2001:db8:1:2::7")).toBe("2001:db8:1::/48");
    expect(logAddress("2001:0db8:0001:0002:0003:0004:0005:0006")).toBe("2001:db8:1::/48");
    expect(logAddress("::1")).toBe("0:0:0::/48");
  });

  it("keeps the whole address when asked, and anything that is not an IP", () => {
    expect(logAddress("203.0.113.77", true)).toBe("203.0.113.77");
    expect(logAddress("unknown")).toBe("unknown");
    expect(logAddress(undefined)).toBeUndefined();
  });
});

describe("the installer's link", () => {
  it("is the one line that keeps its token; every other line still loses it", () => {
    const lines: string[] = [];
    const logger = createLogger({ format: "json", write: (line) => lines.push(line) });
    logger.installLink("Install the site at http://localhost/admin/install#token=abc-123_x");
    logger.warn("Failed with token=abc123");
    const [link, other] = lines.map((line) => JSON.parse(line) as { level: string; msg: string });
    expect(link).toMatchObject({ level: "warn", msg: expect.stringContaining("#token=abc-123_x") });
    expect(other?.msg).toBe("Failed with token=[redacted]");
  });
});
