import { type MailEnvelope, type MailTransport, ValidationError } from "@coreleaf/core";
import type { SecretRef, SmtpMailConfig } from "@coreleaf/schema";
// Only the SMTP transport and the mailer: the package's index would load
// every transport it has (sendmail, SES, streams), which the CMS never uses.
import Mail from "nodemailer/lib/mailer";
import SMTPTransport from "nodemailer/lib/smtp-transport";

/** How long each stage of a delivery may take: within the job's minute. */
export const SMTP_TIMEOUTS = {
  dnsTimeout: 10_000,
  connectionTimeout: 20_000,
  greetingTimeout: 10_000,
  socketTimeout: 40_000,
} as const;

/** Where the credentials are read, and what only tests add. */
export interface SmtpContext {
  env: Readonly<Record<string, string | undefined>>;
  /**
   * Tests only: a certificate authority to trust besides the system's, for a
   * local server's self-signed certificate. Certificates are still checked.
   */
  testCa?: string;
}

/**
 * The fixed options of the SMTP transport (ADR 0059), built from a closed
 * list of keys: TLS always, from the start (`secure`) or by STARTTLS, which
 * is required (a server that cannot upgrade is refused, never used in
 * plain text); certificates always checked; no proxy, no URL, no well-known
 * service. A missing credential variable stops the boot with its path.
 */
export function smtpOptions(config: SmtpMailConfig, context: SmtpContext): SMTPTransport.Options {
  const read = (key: "user" | "pass", ref: SecretRef): string => {
    const value = context.env[ref.$env];
    if (value === undefined || value === "") {
      throw ValidationError.at(
        ["mail", "auth", key],
        `The mail transport needs the environment variable ${ref.$env}, which is not set`,
      );
    }
    return value;
  };
  return {
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    tls: {
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      ...(context.testCa !== undefined && { ca: [context.testCa] }),
    },
    ...(config.auth !== undefined && {
      auth: { user: read("user", config.auth.user), pass: read("pass", config.auth.pass) },
    }),
    ...SMTP_TIMEOUTS,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

/**
 * What the mailer receives for an envelope: only these keys, each from the
 * core's validated message, and the file and URL access turned off for the
 * message too, though it has neither attachments nor HTML.
 */
export function smtpMessage(envelope: MailEnvelope): Mail.Options {
  return {
    from: { name: envelope.from.name, address: envelope.from.address },
    to: [...envelope.to],
    ...(envelope.replyTo !== null && { replyTo: envelope.replyTo }),
    subject: envelope.subject,
    text: envelope.text,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

/** The transport `mail` in `cms.config.ts` sets, read at boot. */
export function createSmtpTransport(config: SmtpMailConfig, context: SmtpContext): MailTransport {
  const options = smtpOptions(config, context);
  const mailer = new Mail(new SMTPTransport(options), {
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send(envelope, signal) {
      signal.throwIfAborted();
      await mailer.sendMail(smtpMessage(envelope));
    },
  };
}
