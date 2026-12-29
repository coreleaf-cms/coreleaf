import { ForbiddenError } from "@coreleaf/core";
import { createMiddleware } from "hono/factory";
import type { ActorEnv } from "../routes/session.ts";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Cross-site request forgery (ADR 0017): a request that changes data and is
 * authenticated by the session cookie must come from the site itself, so its
 * `Origin` must be the site's. Browsers always send `Origin` with these
 * methods, so a missing one is refused too. Requests authenticated otherwise
 * (API keys, phase 6) skip the check.
 */
export function originCheck(baseUrl: string) {
  const site = new URL(baseUrl).origin;
  return createMiddleware<ActorEnv>(async (c, next) => {
    if (UNSAFE_METHODS.has(c.req.method) && c.get("authenticatedBy") === "session") {
      const origin = c.req.header("origin");
      if (origin !== site) {
        throw new ForbiddenError(
          origin === undefined
            ? "Requests that change data need an Origin header"
            : `Requests from ${origin} cannot change data on this site`,
        );
      }
    }
    await next();
  });
}
