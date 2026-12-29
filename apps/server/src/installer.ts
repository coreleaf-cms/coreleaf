import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** How long the setup token works (ADR 0024). */
export const SETUP_TOKEN_TTL_MS = 60 * 60_000;

/** Failed attempts allowed per client and window, like sign-in. */
export const INSTALL_LIMIT = { window: 60, max: 5 } as const;

export type ClaimResult = "claimed" | "invalid" | "expired" | "busy" | "none";

/**
 * The setup token of a site without users (ADR 0024). It lives only in
 * memory, so a restart replaces it; it works for one hour and only once.
 */
export interface Installer {
  /** Generates the token; called at boot when the site has no users. */
  start(): { token: string; expiresAt: Date };
  /** Whether the site waits to be installed. */
  waiting(): boolean;
  /**
   * Takes the token for one install. While it is claimed, no other request
   * can take it, so two installs never run at once.
   */
  claim(candidate: string): ClaimResult;
  /** The install failed before the admin existed: the token works again. */
  release(): void;
  /** The site is installed: the token is gone for good. */
  finish(): void;
}

const digest = (text: string) => createHash("sha256").update(text, "utf8").digest();

export function createInstaller(now: () => Date = () => new Date()): Installer {
  let token: { digest: Buffer; expiresAt: Date } | null = null;
  let claimed = false;

  return {
    start() {
      const value = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now().getTime() + SETUP_TOKEN_TTL_MS);
      token = { digest: digest(value), expiresAt };
      claimed = false;
      return { token: value, expiresAt };
    },
    waiting: () => token !== null,
    claim(candidate) {
      if (token === null) return "none";
      if (claimed) return "busy";
      // Equal-length digests, compared in constant time.
      if (!timingSafeEqual(digest(candidate), token.digest)) return "invalid";
      if (now() >= token.expiresAt) return "expired";
      claimed = true;
      return "claimed";
    },
    release() {
      claimed = false;
    },
    finish() {
      token = null;
      claimed = false;
    },
  };
}

/** Failed attempts by client, in memory, like Better Auth's sign-in limit (ADR 0014). */
export interface AttemptLimiter {
  /** Seconds to wait when the client used its attempts, or `null`. */
  retryAfter(client: string): number | null;
  fail(client: string): void;
}

export function createAttemptLimiter(
  limit: { window: number; max: number } = INSTALL_LIMIT,
  now: () => number = Date.now,
): AttemptLimiter {
  const failures = new Map<string, number[]>();
  const recent = (client: string) => {
    const since = now() - limit.window * 1000;
    const times = (failures.get(client) ?? []).filter((time) => time > since);
    failures.set(client, times);
    return times;
  };
  return {
    retryAfter(client) {
      const times = recent(client);
      if (times.length < limit.max) return null;
      const oldest = times[0] ?? now();
      return Math.max(1, Math.ceil((oldest + limit.window * 1000 - now()) / 1000));
    },
    fail(client) {
      failures.set(client, [...recent(client), now()]);
    },
  };
}
