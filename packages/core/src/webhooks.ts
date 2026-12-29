import { createHmac, timingSafeEqual } from "node:crypto";
import type { VerifyHmacOptions } from "@coreleaf/plugin-kit";

/**
 * Whether `signature` is the HMAC of `payload` with `secret` (ADR 0040),
 * compared in constant time. A malformed signature is `false`, never a throw.
 */
export function verifyHmac(options: VerifyHmacOptions & { payload: string | Uint8Array }): boolean {
  const expected = createHmac(options.algorithm ?? "sha256", options.secret)
    .update(options.payload)
    .digest();
  const encoding = options.encoding ?? "hex";
  const text = options.signature.trim();
  const wellFormed =
    encoding === "hex"
      ? /^[0-9a-fA-F]*$/.test(text) && text.length % 2 === 0
      : /^[A-Za-z0-9+/_-]*={0,2}$/.test(text);
  if (!wellFormed || text.length === 0) return false;
  const given = Buffer.from(text, encoding);
  if (given.length !== expected.length) {
    // Compared anyway, so the time does not tell a length apart.
    timingSafeEqual(expected, expected);
    return false;
  }
  return timingSafeEqual(given, expected);
}

/** A webhook timestamp in milliseconds: Unix seconds, milliseconds or an ISO date; `null` otherwise. */
export function parseWebhookTimestamp(value: string): number | null {
  const text = value.trim();
  if (/^\d{1,13}$/.test(text)) {
    const n = Number(text);
    // Ten digits or fewer are seconds until the year 2286.
    return text.length <= 10 ? n * 1000 : n;
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * The ids a webhook has seen (ADR 0040), each kept for its window and
 * purged after it: a request out of the window is refused by its
 * timestamp, so an id older than that cannot come back. Per process.
 */
export function createReplayGuard(now: () => number = Date.now) {
  const seen = new Map<string, number>();
  let nextPurge = 0;

  function purge(at: number): void {
    if (at < nextPurge) return;
    nextPurge = Number.POSITIVE_INFINITY;
    for (const [key, expires] of seen) {
      if (expires <= at) seen.delete(key);
      else nextPurge = Math.min(nextPurge, expires);
    }
  }

  return {
    /**
     * `ok`, or why the request is refused: its time is missing or outside
     * the window, or its id was seen within it.
     */
    check(
      scope: string,
      timestamp: string | undefined,
      id: string | undefined,
      windowMs: number,
    ): "ok" | "stale" | "replayed" | "missing" {
      const at = now();
      purge(at);
      if (timestamp === undefined || id === undefined || id.length === 0 || id.length > 200) {
        return "missing";
      }
      const sent = parseWebhookTimestamp(timestamp);
      if (sent === null) return "missing";
      if (Math.abs(at - sent) > windowMs) return "stale";
      const key = `${scope}\n${id}`;
      const expires = seen.get(key);
      if (expires !== undefined && expires > at) return "replayed";
      // Kept until the request's time leaves the window, at the latest.
      const until = Math.max(sent, at) + windowMs;
      seen.set(key, until);
      nextPurge = Math.min(nextPurge, until);
      return "ok";
    },
    size: () => seen.size,
  };
}

export type ReplayGuard = ReturnType<typeof createReplayGuard>;

/**
 * A fixed-window rate limit per key (ADR 0040), in memory and per process:
 * with several processes each counts on its own.
 */
export function createRateLimiter(now: () => number = Date.now) {
  const windows = new Map<string, { count: number; resetAt: number }>();
  let nextPurge = 0;

  return {
    /** Counts a request; `null` when allowed, else the seconds until it may try again. */
    hit(key: string, max: number, windowMs: number): number | null {
      const at = now();
      if (at >= nextPurge) {
        nextPurge = at + 60_000;
        for (const [k, w] of windows) if (w.resetAt <= at) windows.delete(k);
      }
      const current = windows.get(key);
      if (current === undefined || current.resetAt <= at) {
        windows.set(key, { count: 1, resetAt: at + windowMs });
        return null;
      }
      current.count += 1;
      return current.count > max ? Math.max(1, Math.ceil((current.resetAt - at) / 1000)) : null;
    },
    size: () => windows.size,
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;
