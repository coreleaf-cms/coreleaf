import { ConflictError, type UsersService } from "@coreleaf/core";
import { type MailStatusResponse, mailApi } from "@coreleaf/sdk";
import { RateLimitedError } from "../http/errors.ts";
import type { RouteRegistry } from "../http/registry.ts";

/** What Settings › Email reads and does (ADR 0059). */
export interface MailRoutesContext {
  users: UsersService;
  mail?:
    | {
        status(): Promise<MailStatusResponse>;
        /** Sends the test message now, without the queue; throws what the server answered. */
        sendTest(to: string): Promise<void>;
      }
    | undefined;
  /** Default: the clock. */
  now?: () => number;
}

/** Test messages a user may send in an hour: a check, never a way to send mail. */
export const TEST_MAIL_PER_HOUR = 5;
const HOUR = 60 * 60 * 1000;

/** The transport, read-only; a test message to the admin who asks, and only to them. */
export function mailRoutes(routes: RouteRegistry, context: MailRoutesContext): void {
  const now = context.now ?? Date.now;
  /** Per user, the times of their test messages in the last hour. */
  const sent = new Map<string, number[]>();

  routes.implement(mailApi.status, {
    access: { capability: "settings:manage" },
    handler: async () =>
      context.mail === undefined
        ? { transport: null, queue: { pending: 0, dead: 0 } }
        : context.mail.status(),
  });

  routes.implement(mailApi.test, {
    access: { capability: "settings:manage" },
    async handler({ actor }) {
      if (actor.type !== "user") throw new ConflictError("Only a signed-in admin can send a test");
      const mail = context.mail;
      const status = await mail?.status();
      if (mail === undefined || status?.transport == null) {
        throw new ConflictError("No mail server is configured: set mail in cms.config.ts");
      }
      const at = now();
      const recent = (sent.get(actor.id) ?? []).filter((time) => time > at - HOUR);
      if (recent.length >= TEST_MAIL_PER_HOUR) {
        const oldest = recent[0] ?? at;
        throw new RateLimitedError(
          Math.ceil((oldest + HOUR - at) / 1000),
          `You sent ${TEST_MAIL_PER_HOUR} test messages this hour: try again later`,
        );
      }
      recent.push(at);
      sent.set(actor.id, recent);
      const { email } = await context.users.get(actor.id, { actor });
      try {
        await mail.sendTest(email);
      } catch (error) {
        throw new ConflictError(
          `The mail server did not take the message: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return { sentTo: email };
    },
  });
}
