import { describe, expect, it } from "vitest";
import { createAttemptLimiter, createInstaller, SETUP_TOKEN_TTL_MS } from "./installer.ts";

describe("the setup token", () => {
  it("is taken once, and works again only if the install failed", () => {
    const installer = createInstaller();
    expect(installer.waiting()).toBe(false);
    expect(installer.claim("anything")).toBe("none");
    const { token } = installer.start();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(installer.claim("wrong")).toBe("invalid");
    expect(installer.claim(token)).toBe("claimed");
    expect(installer.claim(token)).toBe("busy");
    installer.release();
    expect(installer.claim(token)).toBe("claimed");
    installer.finish();
    expect(installer.waiting()).toBe(false);
    expect(installer.claim(token)).toBe("none");
  });

  it("expires after one hour", () => {
    let time = Date.parse("2026-12-05T10:00:00Z");
    const installer = createInstaller(() => new Date(time));
    const { token, expiresAt } = installer.start();
    expect(expiresAt.getTime() - time).toBe(SETUP_TOKEN_TTL_MS);
    time += SETUP_TOKEN_TTL_MS;
    expect(installer.claim(token)).toBe("expired");
  });

  it("is replaced when a new one is generated, as at a restart", () => {
    const installer = createInstaller();
    const first = installer.start().token;
    const second = installer.start().token;
    expect(second).not.toBe(first);
    expect(installer.claim(first)).toBe("invalid");
    expect(installer.claim(second)).toBe("claimed");
  });
});

describe("the attempt limiter", () => {
  it("counts failures by client within the window", () => {
    let time = 0;
    const limiter = createAttemptLimiter({ window: 60, max: 2 }, () => time);
    limiter.fail("a");
    expect(limiter.retryAfter("a")).toBeNull();
    limiter.fail("a");
    expect(limiter.retryAfter("a")).toBe(60);
    expect(limiter.retryAfter("b")).toBeNull();
    time = 30_000;
    expect(limiter.retryAfter("a")).toBe(30);
    time = 60_001;
    expect(limiter.retryAfter("a")).toBeNull();
  });
});
