import type { PasswordHasher } from "@coreleaf/core";
import {
  authAdapter,
  authSchemaOptions,
  type Database,
  recordSignIn,
  sessionOf,
} from "@coreleaf/db";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@coreleaf/schema";
import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { getCookies } from "better-auth/cookies";
import { hashPassword } from "better-auth/crypto";

/**
 * Seconds the session read from its signed cookie is trusted (ADR 0042): the
 * public site reads it without the database, and a change of role or a
 * revocation shows there when it ends. The admin's API never trusts it.
 */
export const SESSION_COOKIE_CACHE_SECONDS = 60;

/** Sign-in attempts allowed per client and window (in memory in phase 1, ADR 0014). */
export const SIGN_IN_LIMIT = { window: 60, max: 5 } as const;

export interface AuthOptions {
  database: Database;
  secret: string;
  baseUrl: string;
  /** Whether visitors use HTTPS (`CMS_BASE_URL`): the cookies are then `Secure` (ADR 0054). */
  https: boolean;
}

/**
 * Better Auth for the CMS (ADR 0014): email and password, public sign-up
 * closed, the CMS tables through `authAdapter`, rate-limited sign-in and
 * `httpOnly`, `sameSite=lax` cookies (`Secure` when the site is served over HTTPS).
 */
export function createAuth(options: AuthOptions) {
  return betterAuth({
    ...authSchemaOptions,
    appName: "cms",
    database: authAdapter(options.database),
    secret: options.secret,
    baseURL: options.baseUrl,
    basePath: "/api/auth",
    session: {
      ...authSchemaOptions.session,
      cookieCache: { enabled: true, maxAge: SESSION_COOKIE_CACHE_SECONDS, strategy: "compact" },
    },
    trustedOrigins: [options.baseUrl],
    hooks: {
      // A user's last sign-in (ADR 0052): only once the sign-in made a session.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const user = ctx.context.newSession?.user;
        if (user === undefined) return;
        await recordSignIn(sessionOf(options.database), user.id, new Date().toISOString());
      }),
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    rateLimit: {
      enabled: true,
      storage: "memory",
      customRules: { "/sign-in/email": SIGN_IN_LIMIT },
    },
    advanced: {
      ...authSchemaOptions.advanced,
      cookiePrefix: COOKIE_PREFIX,
      // Set by the server from the socket (app.ts), never taken from the client.
      ipAddress: { ipAddressHeaders: ["x-cms-client-ip"] },
      useSecureCookies: options.https,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export const COOKIE_PREFIX = "cms";

/**
 * The exact names of the session cookie, as Better Auth derives them from
 * the options of `createAuth`: with and without `__Secure-`, which it adds
 * when `useSecureCookies` is on. A request with either has a session, and
 * the page cache does not serve or store its pages (ADR 0028).
 */
export function sessionCookieNames(): readonly string[] {
  return [true, false].map(
    (useSecureCookies) =>
      getCookies({ advanced: { cookiePrefix: COOKIE_PREFIX, useSecureCookies } }).sessionToken.name,
  );
}

/** Hashes passwords the way Better Auth verifies them, for the users service. */
export const betterAuthPasswords: PasswordHasher = { hash: hashPassword };
