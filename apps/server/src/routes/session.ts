import {
  type Actor,
  ANONYMOUS_ACTOR,
  type CapabilityRegistry,
  CMS_VERSION,
  PasswordChangeRequiredError,
  type User,
  type UsersService,
  userActor,
  ValidationError,
} from "@coreleaf/core";
import { RoleSchema } from "@coreleaf/schema";
import { api } from "@coreleaf/sdk";
import { APIError } from "better-auth/api";
import { createMiddleware } from "hono/factory";
import type { Auth } from "../auth.ts";
import type { RouteRegistry } from "../http/registry.ts";

/** Variables every route can read: who makes the request (ADR 0009, ADR 0014). */
export interface ActorEnv {
  Variables: {
    actor: Actor;
    /** How the actor was authenticated; `session` means the cookie (ADR 0017). */
    authenticatedBy: "session" | null;
    /** An admin set the password and the user has not changed it yet (D5 of phase 2 task 10). */
    passwordChangeRequired: boolean;
  };
}

/** What a user who must change their password may still do, besides signing out. */
const ALLOWED_BEFORE_PASSWORD_CHANGE = [
  { method: "GET", path: "/api/me" },
  { method: "POST", path: "/api/me/password" },
] as const;

/** Better Auth's endpoints that stay open while the password must change. */
export const BETTER_AUTH_OPEN_PATHS: readonly string[] = [
  "/api/auth/sign-in/email",
  "/api/auth/sign-out",
  "/api/auth/get-session",
];

/**
 * Turns the session into the actor the core checks. Requests without a valid
 * session, or whose user has an unknown role, act as anonymous visitors.
 */
export function actorMiddleware(auth: Auth) {
  return createMiddleware<ActorEnv>(async (c, next) => {
    // From the database, never the cookie's copy: a revoked session or a
    // changed role stops at once in the admin (ADR 0042).
    const session = await auth.api.getSession({
      headers: c.req.raw.headers,
      query: { disableCookieCache: true },
    });
    const role = RoleSchema.safeParse((session?.user as { role?: unknown } | undefined)?.role);
    const signedIn = session !== null && role.success;
    c.set("actor", signedIn ? userActor(session.user.id, role.data) : ANONYMOUS_ACTOR);
    c.set("authenticatedBy", signedIn ? "session" : null);
    const mustChange = (session?.user as { mustChangePassword?: unknown } | undefined)
      ?.mustChangePassword;
    c.set("passwordChangeRequired", signedIn && mustChange === true);
    await next();
  });
}

/**
 * Until a user changes a password an admin set, the API answers
 * `password_change_required` to everything but `/api/me`, the change itself
 * and Better Auth's sign-out (D5 of phase 2 task 10).
 */
export function passwordChangeGate() {
  return createMiddleware<ActorEnv>(async (c, next) => {
    if (c.get("passwordChangeRequired")) {
      const allowed = ALLOWED_BEFORE_PASSWORD_CHANGE.some(
        ({ method, path }) => c.req.method === method && c.req.path === path,
      );
      if (!allowed) throw new PasswordChangeRequiredError();
    }
    await next();
  });
}

const meOf = (user: User, capabilities: CapabilityRegistry) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  capabilities: capabilities.capabilitiesOf(user.role),
  mustChangePassword: user.mustChangePassword,
  version: CMS_VERSION,
});

/** `/api/me`: the signed-in user's own account, its name and its password. */
export function sessionRoutes(
  routes: RouteRegistry,
  users: UsersService,
  capabilities: CapabilityRegistry,
  auth: Auth,
): void {
  routes.implement(api.me, {
    access: "session",
    async handler({ actor }) {
      if (actor.type !== "user") throw new Error("unreachable: access is session");
      return meOf(await users.get(actor.id, { actor }), capabilities);
    },
  });

  routes.implement(api.account.update, {
    access: "session",
    async handler({ body, actor }) {
      return meOf(await users.updateOwnAccount(body, { actor }), capabilities);
    },
  });

  // Better Auth checks the current password, stores the new one and starts a
  // new session; every other session of the user ends.
  routes.implement(api.account.changePassword, {
    access: "session",
    async handler({ body, actor, c }) {
      try {
        const { headers } = await auth.api.changePassword({
          body: { ...body, revokeOtherSessions: true },
          headers: c.req.raw.headers,
          returnHeaders: true,
        });
        for (const cookie of headers.getSetCookie()) {
          c.header("set-cookie", cookie, { append: true });
        }
      } catch (error) {
        if (error instanceof APIError && error.body?.code === "INVALID_PASSWORD") {
          throw ValidationError.at(["currentPassword"], "The current password is not correct");
        }
        throw error;
      }
      await users.ownPasswordChanged({ actor });
      return undefined;
    },
  });
}
