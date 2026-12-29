import {
  type CapabilityRegistry,
  CMS_VERSION,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  type SettingsService,
  type UsersService,
  userActor,
} from "@coreleaf/core";
import { api } from "@coreleaf/sdk";
import type { Context } from "hono";
import type { Auth } from "../auth.ts";
import { RateLimitedError } from "../http/errors.ts";
import type { RouteRegistry } from "../http/registry.ts";
import { type AttemptLimiter, createAttemptLimiter, type Installer } from "../installer.ts";
import type { SampleContent } from "../sample-content.ts";
import type { ActorEnv } from "./session.ts";

export interface InstallContext {
  installer: Installer;
  /** Whether the site has any user: the installer is gone then. */
  hasUsers(): Promise<boolean>;
  /** Creates the encryption key file when there is no key (ADR 0025). */
  ensureEncryptionKey(): void;
  /** Failed attempts by client. Default: like sign-in. */
  limiter?: AttemptLimiter | undefined;
  /** Whether the server was started by `cms dev`: the sample content's box starts checked. */
  dev?: boolean | undefined;
}

export interface InstallRoutesContext extends InstallContext {
  users: UsersService;
  settings: SettingsService;
  sampleContent: SampleContent | undefined;
  capabilities: CapabilityRegistry;
  auth: Auth;
  clientIp(c: Context<ActorEnv>): string | undefined;
}

const NOT_FOUND = "The site is installed";

/** The web installer (ADR 0024). */
export function installRoutes(routes: RouteRegistry, context: InstallRoutesContext): void {
  const { installer, settings } = context;
  const limiter = context.limiter ?? createAttemptLimiter();

  /** The installer exists only while the site has no users. */
  async function requireWaiting(): Promise<void> {
    if (installer.waiting() && (await context.hasUsers())) installer.finish();
    if (!installer.waiting()) throw new NotFoundError(NOT_FOUND);
  }

  const locked = (key: string) => settings.registry.isLocked(key);

  routes.implement(api.install.status, {
    access: "public",
    async handler() {
      await requireWaiting();
      const siteName = await settings.value("siteName");
      return {
        siteName: {
          value: typeof siteName === "string" ? siteName : null,
          locked: locked("siteName"),
        },
        locale: {
          value: String(await settings.value("defaultLocale")),
          locked: locked("defaultLocale") || locked("enabledLocales"),
        },
        sampleContent: {
          available: context.sampleContent?.available() ?? false,
          checked: context.dev === true,
        },
      };
    },
  });

  routes.implement(api.install.run, {
    access: "public",
    async handler({ body, c }) {
      await requireWaiting();
      const client = context.clientIp(c) ?? "unknown";
      const wait = limiter.retryAfter(client);
      if (wait !== null) throw new RateLimitedError(wait);

      const claim = installer.claim(body.token);
      if (claim === "none") throw new NotFoundError(NOT_FOUND);
      if (claim === "busy") throw new ConflictError("The site is being installed");
      if (claim !== "claimed") {
        limiter.fail(client);
        throw new ForbiddenError(
          claim === "expired"
            ? "The setup token expired: restart the server to print a new one in its log"
            : "The setup token is not valid: use the link printed in the server log",
        );
      }

      let created = false;
      try {
        context.ensureEncryptionKey();
        const result = await context.users.bootstrapAdmin(body.admin);
        if (result.status !== "created") throw new NotFoundError(NOT_FOUND);
        created = true;
        const canSetLocale = !locked("defaultLocale") && !locked("enabledLocales");
        const values = {
          ...(body.siteName !== undefined && !locked("siteName") && { siteName: body.siteName }),
          ...(body.locale !== undefined &&
            canSetLocale && { defaultLocale: body.locale, enabledLocales: [body.locale] }),
        };
        // The new admin stores the answers: routes never act as the system (ADR 0014).
        const admin = { actor: userActor(result.user.id, result.user.role) };
        await settings.update(values, admin);
        installer.finish();
        if (body.sampleContent === true && context.sampleContent?.available() === true) {
          // The answer does not wait for the load; System says how it went.
          await context.sampleContent.begin(admin);
        }

        // The new admin is signed in by this same request: there is no
        // moment between creating the admin and its session.
        const { headers } = await context.auth.api.signInEmail({
          body: { email: result.user.email, password: body.admin.password },
          returnHeaders: true,
        });
        for (const cookie of headers.getSetCookie())
          c.header("set-cookie", cookie, { append: true });
        const { user } = result;
        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          capabilities: context.capabilities.capabilitiesOf(user.role),
          mustChangePassword: false,
          // Signed in by now: the response sets the session's cookie.
          version: CMS_VERSION,
        };
      } finally {
        if (!created) installer.release();
        else installer.finish();
      }
    },
  });
}
