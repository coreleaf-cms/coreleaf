import type { CapabilityRegistry } from "@coreleaf/core";
import { type Role, RoleSchema } from "@coreleaf/schema";
import { getCookieCache } from "better-auth/cookies";
import { z } from "zod";
import { type Auth, COOKIE_PREFIX } from "../auth.ts";

/**
 * Who asks for a public page (ADR 0042), known without the database:
 * - `anonymous`: no session cookie;
 * - `member`: signed in, without `content:edit`, so served cached pages of
 *   its variant;
 * - `editor`: can edit content, never served or stored from the cache.
 * `setCookies` is set when the session's signed copy had to be renewed: the
 * response carries the new cookie and is never stored.
 */
export type PublicVisitor =
  | { kind: "anonymous"; setCookies?: readonly string[] }
  | { kind: "member" | "editor"; user: { id: string; role: Role }; setCookies?: readonly string[] };

/** What the signed cookie holds that the site reads. */
const CachedSessionSchema = z.object({
  user: z.object({ id: z.string().min(1), role: z.unknown() }),
});

export interface VisitorReaderOptions {
  auth: Auth;
  secret: string;
  /** Whether visitors use HTTPS: the session cookie is then the `Secure` one (ADR 0054). */
  https: boolean;
  capabilities: CapabilityRegistry;
  /** The exact names of the session cookie: without one, the visitor is anonymous. */
  sessionCookies: readonly string[];
}

export function createVisitorReader(options: VisitorReaderOptions) {
  const sessionCookies = new Set(options.sessionCookies);

  const classify = (id: string, role: unknown, setCookies?: readonly string[]): PublicVisitor => {
    const known = RoleSchema.safeParse(role);
    const extra = setCookies === undefined || setCookies.length === 0 ? {} : { setCookies };
    // A role this site does not know acts as a visitor without a session.
    if (!known.success) return { kind: "anonymous", ...extra };
    const edits = options.capabilities.capabilitiesOf(known.data).includes("content:edit");
    return { kind: edits ? "editor" : "member", user: { id, role: known.data }, ...extra };
  };

  return async function read(headers: Headers): Promise<PublicVisitor> {
    if (!hasCookie(headers.get("cookie"), sessionCookies)) return { kind: "anonymous" };
    // The signed copy first: no query while it is valid.
    const cached = CachedSessionSchema.safeParse(
      await getCookieCache(headers, {
        cookiePrefix: COOKIE_PREFIX,
        isSecure: options.https,
        secret: options.secret,
        strategy: "compact",
      }).catch(() => null),
    );
    if (cached.success) return classify(cached.data.user.id, cached.data.user.role);
    // Gone or stale: one read of the database, which renews the copy.
    const { headers: answered, response } = await options.auth.api.getSession({
      headers,
      returnHeaders: true,
    });
    const setCookies = answered.getSetCookie();
    if (response === null) return { kind: "anonymous", setCookies };
    const user = response.user as { id: string; role?: unknown };
    return classify(user.id, user.role, setCookies);
  };
}

export type VisitorReader = ReturnType<typeof createVisitorReader>;

/** Whether the `Cookie` header names one of the cookies. */
export function hasCookie(header: string | null | undefined, names: ReadonlySet<string>): boolean {
  if (header === null || header === undefined || header === "") return false;
  return header.split(";").some((part) => {
    const name = part.split("=", 1)[0]?.trim() ?? "";
    return names.has(name);
  });
}
