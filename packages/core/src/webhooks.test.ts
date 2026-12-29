import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createRateLimiter,
  createReplayGuard,
  parseWebhookTimestamp,
  verifyHmac,
} from "./webhooks.ts";

describe("verifyHmac (ADR 0040)", () => {
  const payload = '{"id":"evt_1"}';
  const hex = createHmac("sha256", "s3cret").update(payload).digest("hex");

  it("accepts the HMAC of the payload, in hex or base64", () => {
    expect(verifyHmac({ secret: "s3cret", payload, signature: hex })).toBe(true);
    expect(
      verifyHmac({ secret: "s3cret", payload: Buffer.from(payload), signature: hex.toUpperCase() }),
    ).toBe(true);
    const base64 = createHmac("sha512", "s3cret").update(payload).digest("base64");
    expect(
      verifyHmac({
        algorithm: "sha512",
        secret: "s3cret",
        payload,
        signature: base64,
        encoding: "base64",
      }),
    ).toBe(true);
  });

  it("refuses another secret, payload, a cut or malformed signature, without throwing", () => {
    expect(verifyHmac({ secret: "other", payload, signature: hex })).toBe(false);
    expect(verifyHmac({ secret: "s3cret", payload: `${payload} `, signature: hex })).toBe(false);
    expect(verifyHmac({ secret: "s3cret", payload, signature: hex.slice(0, -2) })).toBe(false);
    expect(verifyHmac({ secret: "s3cret", payload, signature: "" })).toBe(false);
    expect(verifyHmac({ secret: "s3cret", payload, signature: "zz" })).toBe(false);
    expect(verifyHmac({ secret: "s3cret", payload, signature: "abc" })).toBe(false);
    expect(verifyHmac({ secret: "s3cret", payload, signature: "%%%", encoding: "base64" })).toBe(
      false,
    );
  });
});

describe("webhook replay protection (ADR 0040)", () => {
  it("reads seconds, milliseconds and ISO dates", () => {
    expect(parseWebhookTimestamp("1765713600")).toBe(1765713600000);
    expect(parseWebhookTimestamp("1765713600123")).toBe(1765713600123);
    expect(parseWebhookTimestamp("2026-12-14T12:00:00Z")).toBe(Date.parse("2026-12-14T12:00:00Z"));
    expect(parseWebhookTimestamp("yesterday")).toBeNull();
    expect(parseWebhookTimestamp("")).toBeNull();
  });

  it("refuses a stale time and a seen id, and forgets ids once their window passed", () => {
    let clock = 1_000_000_000_000;
    const guard = createReplayGuard(() => clock);
    const seconds = () => String(Math.floor(clock / 1000));
    const window = 300_000;
    expect(guard.check("hook", seconds(), "evt_1", window)).toBe("ok");
    expect(guard.check("hook", seconds(), "evt_1", window)).toBe("replayed");
    expect(guard.check("other", seconds(), "evt_1", window)).toBe("ok");
    expect(guard.check("hook", String(Math.floor((clock - 301_000) / 1000)), "evt_2", window)).toBe(
      "stale",
    );
    expect(guard.check("hook", String(Math.floor((clock + 301_000) / 1000)), "evt_2", window)).toBe(
      "stale",
    );
    expect(guard.check("hook", undefined, "evt_3", window)).toBe("missing");
    expect(guard.check("hook", seconds(), undefined, window)).toBe("missing");
    expect(guard.check("hook", "soon", "evt_3", window)).toBe("missing");
    expect(guard.size()).toBe(2);
    clock += window + 1000;
    expect(guard.check("hook", seconds(), "evt_9", window)).toBe("ok");
    // The old ids are gone: the table holds only what can still come back.
    expect(guard.size()).toBe(1);
  });
});

describe("the rate limiter", () => {
  it("allows max requests per key in a window, then says when to try again", () => {
    let clock = 0;
    const limiter = createRateLimiter(() => clock);
    expect(limiter.hit("a", 2, 10_000)).toBeNull();
    expect(limiter.hit("a", 2, 10_000)).toBeNull();
    expect(limiter.hit("a", 2, 10_000)).toBe(10);
    expect(limiter.hit("b", 2, 10_000)).toBeNull();
    clock = 10_000;
    expect(limiter.hit("a", 2, 10_000)).toBeNull();
    clock = 200_000;
    limiter.hit("c", 2, 10_000);
    expect(limiter.size()).toBe(1);
  });
});
