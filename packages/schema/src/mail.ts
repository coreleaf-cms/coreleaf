import { z } from "zod";
import { SecretRefSchema } from "./config-files.ts";

/** The most recipients one message has (ADR 0059). */
export const MAIL_MAX_RECIPIENTS = 10;
/** The longest subject, in characters. */
export const MAIL_SUBJECT_MAX = 200;
/** The longest body, in characters: plain text only. */
export const MAIL_TEXT_MAX = 32_000;
/** Messages a plugin may send in an hour, unless `mail.maxPerHour` says otherwise. */
export const DEFAULT_MAIL_MAX_PER_HOUR = 100;

/**
 * Control characters: CR and LF would start a new header line, the others
 * have no place in a header either.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to find them.
const CONTROL = /[\u0000-\u001f\u007f]/;

/** A text that goes in a header: no line breaks, no control characters. */
const headerText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => !CONTROL.test(text), {
      message: "Use one line, without control characters",
      params: { code: "mail_header_control" },
    });

/**
 * A bare address, `name@example.com`: never a display name, a group or a
 * list, so nothing in it can become another header or another recipient.
 */
export const MailAddressSchema = z
  .email({ error: "Enter an email address" })
  .max(254)
  .refine((address) => !CONTROL.test(address), { message: "Enter an email address" });

/**
 * What a plugin sends with `context.mail.send` (ADR 0059): recipients, a
 * subject and a plain text body. The sender is always the site's
 * (`mail.from` in `cms.config.ts`) and no other header can be set: a
 * visitor's address may only go in `replyTo`.
 */
export const MailMessageSchema = z.strictObject({
  to: z
    .array(MailAddressSchema)
    .min(1, { error: "Give at least one recipient" })
    .max(MAIL_MAX_RECIPIENTS, { error: `At most ${MAIL_MAX_RECIPIENTS} recipients` }),
  subject: headerText(MAIL_SUBJECT_MAX),
  /** Plain text: no HTML is ever sent. */
  text: z.string().max(MAIL_TEXT_MAX),
  replyTo: MailAddressSchema.optional(),
});
export type MailMessageInput = z.input<typeof MailMessageSchema>;
export type MailMessage = z.output<typeof MailMessageSchema>;

/**
 * How the site sends mail (ADR 0059): one SMTP server, read at boot and
 * read-only in the admin. The credentials are `{ "$env": NAME }`
 * references, never values: `cms.config.ts` goes to version control.
 */
export const SmtpMailConfigSchema = z.strictObject({
  transport: z.literal("smtp"),
  host: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9.-]+$/, "Use a host name or an IPv4 address"),
  /** 587 with STARTTLS by default; 465 with `secure: true`. */
  port: z.int().min(1).max(65_535).default(587),
  /**
   * `true`: TLS from the start (port 465). `false`: STARTTLS, required: a
   * server that cannot upgrade the connection is refused.
   */
  secure: z.boolean().default(false),
  auth: z.strictObject({ user: SecretRefSchema, pass: SecretRefSchema }).optional(),
  from: z.strictObject({
    address: MailAddressSchema,
    /** The sender's name; the site's name when not set. */
    name: headerText(100).optional(),
  }),
  /** Messages each plugin may send in an hour. */
  maxPerHour: z.int().min(1).max(10_000).default(DEFAULT_MAIL_MAX_PER_HOUR),
});
export type SmtpMailConfig = z.output<typeof SmtpMailConfigSchema>;

export const MailConfigSchema = z.discriminatedUnion("transport", [SmtpMailConfigSchema]);
export type MailConfigInput = z.input<typeof MailConfigSchema>;
export type MailConfig = z.output<typeof MailConfigSchema>;
