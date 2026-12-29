// The site's mail as Settings › Email shows it (ADR 0059): the transport set
// in `cms.config.ts`, read-only and without its password, the queue, and a
// test message to the admin who asks. Its own module, kept out of `api`: the
// admin loads it with that screen.
import { z } from "zod";
import { defineRoute, json } from "../route.ts";

export const MailStatusResponseSchema = z.strictObject({
  /** The SMTP server of `cms.config.ts`; `null` when the site has none. Never its password. */
  transport: z
    .strictObject({
      host: z.string(),
      port: z.number().int(),
      /** TLS from the start (465); otherwise STARTTLS, always required. */
      secure: z.boolean(),
      /**
       * The environment variables of its credentials, never their values (a
       * provider's user may be a token), and whether both are set; `null`
       * without credentials.
       */
      auth: z.strictObject({ user: z.string(), password: z.string(), set: z.boolean() }).nullable(),
      from: z.strictObject({ address: z.string(), name: z.string().nullable() }),
      maxPerHour: z.number().int(),
    })
    .nullable(),
  /** The messages waiting to be delivered, and those that ran out of attempts. */
  queue: z.strictObject({ pending: z.number().int().min(0), dead: z.number().int().min(0) }),
});

export type MailStatusResponse = z.infer<typeof MailStatusResponseSchema>;

export const TestMailResponseSchema = z.strictObject({
  /** The address it went to: always the signed-in admin's own. */
  sentTo: z.string(),
});

export type TestMailResponse = z.infer<typeof TestMailResponseSchema>;

export const mailStatus = defineRoute({
  method: "GET",
  path: "/api/mail/status",
  summary: "The mail server of cms.config.ts, without its password, and the queue of messages",
  response: json(MailStatusResponseSchema),
});

export const sendTestMail = defineRoute({
  method: "POST",
  path: "/api/mail/test",
  summary: "Sends a test message now to the signed-in admin's own address, 5 an hour at most",
  response: json(TestMailResponseSchema),
});

/** The mail routes, kept out of `api`. */
export const mailApi = { status: mailStatus, test: sendTestMail };
