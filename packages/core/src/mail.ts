import {
  type Database,
  deleteJobsById,
  enqueueJob,
  type JobRecord,
  listJobsNamed,
  sessionOf,
} from "@coreleaf/db";
import type { MailSendOptions, PluginMail } from "@coreleaf/plugin-kit";
import { type MailMessage, MailMessageSchema } from "@coreleaf/schema";
import { z } from "zod";
import { ConflictError, ValidationError } from "./errors.ts";
import { JOB_PAYLOAD_MAX_BYTES } from "./jobs.ts";
import { recordSiteNotices } from "./site-notices.ts";
import { parse } from "./values.ts";

/**
 * The name of the core's mail jobs (ADR 0059). Names that start with `cms:`
 * are the core's: a plugin can neither declare nor queue them.
 */
export const MAIL_JOB = "cms:mail";
/** The longest a message waits to be delivered, dead or not: it holds personal data. */
export const MAIL_KEEP_MAX_MS = 7 * 24 * 60 * 60 * 1000;
/** Attempts of a mail job before it is dead. */
export const MAIL_ATTEMPTS = 5;
const HOUR_MS = 60 * 60 * 1000;

/**
 * What a transport sends: the message as the core built it, from a closed
 * list of keys. Nothing a plugin wrote reaches the transport as an object.
 */
export interface MailEnvelope {
  readonly from: { readonly address: string; readonly name: string };
  readonly to: readonly string[];
  readonly replyTo: string | null;
  readonly subject: string;
  readonly text: string;
}

/** A way to deliver mail: SMTP in the server, an array in tests. */
export interface MailTransport {
  /** Delivers one message; throws when it is not accepted. */
  send(envelope: MailEnvelope, signal: AbortSignal): Promise<void>;
}

/** The parts of `mail` in `cms.config.ts` the core reads. */
export interface MailSettings {
  readonly from: { readonly address: string; readonly name?: string | undefined };
  readonly maxPerHour: number;
}

/** A queued message, as the job stores it until it is delivered or dropped. */
const MailPayloadSchema = z.strictObject({
  message: MailMessageSchema,
  expiresAt: z.iso.datetime(),
});

export interface MailServiceOptions {
  database: Database;
  /** `null` without `mail` in `cms.config.ts`: nothing is sent. */
  transport: MailTransport | null;
  settings: MailSettings | null;
  /** The sender's name when `mail.from.name` is not set. */
  siteName: () => Promise<string>;
  now?: () => Date;
  log?: (level: "info" | "warn", message: string) => void;
}

export interface MailService {
  /** Whether a transport is configured. */
  readonly configured: boolean;
  /** A plugin's `context.mail`; the context checks `mail:send` first. */
  forPlugin(plugin: string): PluginMail;
  /** The job's handler: delivers a queued message, or drops one past its time. */
  deliver(job: JobRecord, signal: AbortSignal): Promise<void>;
  /** Sends a message now, without the queue: the admin's test message. */
  sendNow(message: MailMessage, signal?: AbortSignal): Promise<void>;
  /** Deletes the queued messages past their time, dead ones included; how many. */
  purge(): Promise<number>;
}

/** The notices' sources: one for a missing transport, one per plugin over its limit. */
const UNCONFIGURED_SOURCE = "mail:unconfigured";
const limitSource = (plugin: string) => `mail:limit:${plugin}`;

/**
 * The core's mail (ADR 0059): a plugin's message is validated, counted
 * against its hourly limit and queued as a job of its own, which a runner
 * delivers with retries. A message keeps at most 7 days, or less when the
 * plugin says so, and is never delivered after that.
 */
export function createMailService(options: MailServiceOptions): MailService {
  const { database, transport, settings } = options;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});
  /** When each plugin's messages of the last hour were queued; in this process. */
  const sent = new Map<string, number[]>();
  /** The plugins over their limit, since when: their notice clears an hour later. */
  const limited = new Map<string, number>();
  const session = () => sessionOf(database);

  async function envelopeOf(message: MailMessage): Promise<MailEnvelope> {
    if (settings === null) throw new ConflictError("No mail transport is configured");
    return {
      from: {
        address: settings.from.address,
        name: settings.from.name ?? (await options.siteName()),
      },
      to: [...message.to],
      replyTo: message.replyTo ?? null,
      subject: message.subject,
      text: message.text,
    };
  }

  /** Counts a message against the plugin's hour; false when it is over its limit. */
  async function count(plugin: string, limit: number): Promise<boolean> {
    const at = now().getTime();
    const recent = (sent.get(plugin) ?? []).filter((time) => time > at - HOUR_MS);
    const since = limited.get(plugin);
    if (since !== undefined && since <= at - HOUR_MS && recent.length < limit) {
      limited.delete(plugin);
      await recordSiteNotices(session(), limitSource(plugin), []);
    }
    if (recent.length >= limit) {
      sent.set(plugin, recent);
      if (!limited.has(plugin)) {
        limited.set(plugin, at);
        await recordSiteNotices(
          session(),
          limitSource(plugin),
          [
            {
              code: "mail_limit_reached",
              subject: `plugin:${plugin}`,
              message: `The plugin "${plugin}" sent its ${limit} messages for the hour: the messages over the limit were not sent`,
            },
          ],
          (text) => log("warn", text),
        );
      }
      return false;
    }
    recent.push(at);
    sent.set(plugin, recent);
    return true;
  }

  return {
    configured: transport !== null && settings !== null,

    forPlugin(plugin) {
      return {
        async send(input, sendOptions: MailSendOptions = {}) {
          const message = parse(MailMessageSchema, input);
          if (transport === null || settings === null) {
            await recordSiteNotices(
              session(),
              UNCONFIGURED_SOURCE,
              [
                {
                  code: "mail_unconfigured",
                  subject: `plugin:${plugin}`,
                  message: `The plugin "${plugin}" sends mail, but no transport is configured: set mail in cms.config.ts`,
                },
              ],
              (text) => log("warn", text),
            );
            throw new ConflictError("No mail transport is configured: set mail in cms.config.ts");
          }
          if (!(await count(plugin, settings.maxPerHour))) {
            throw new ConflictError(
              `The plugin "${plugin}" sent its ${settings.maxPerHour} messages for the hour`,
            );
          }
          const at = now();
          const latest = at.getTime() + MAIL_KEEP_MAX_MS;
          const keepUntil = sendOptions.keepUntil?.getTime();
          const expiresAt = new Date(
            keepUntil === undefined || Number.isNaN(keepUntil)
              ? latest
              : Math.min(keepUntil, latest),
          );
          const payload = { message, expiresAt: expiresAt.toISOString() };
          if (Buffer.byteLength(JSON.stringify(payload)) > JOB_PAYLOAD_MAX_BYTES) {
            throw ValidationError.at(["text"], "The message is too long");
          }
          await enqueueJob(database, {
            plugin,
            name: MAIL_JOB,
            key: null,
            payload,
            runAt: at,
            maxAttempts: MAIL_ATTEMPTS,
            everyMs: null,
          });
        },
      };
    },

    async deliver(job, signal) {
      const parsed = MailPayloadSchema.safeParse(job.payload);
      if (!parsed.success) {
        log("warn", `A mail job of "${job.plugin}" was not readable: it was dropped`);
        return;
      }
      if (new Date(parsed.data.expiresAt).getTime() <= now().getTime()) {
        log("info", `A message of "${job.plugin}" passed its time unsent: it was dropped`);
        return;
      }
      if (transport === null) throw new Error("No mail transport is configured");
      await transport.send(await envelopeOf(parsed.data.message), signal);
    },

    async sendNow(message, signal = new AbortController().signal) {
      if (transport === null) throw new ConflictError("No mail transport is configured");
      await transport.send(await envelopeOf(parse(MailMessageSchema, message)), signal);
    },

    async purge() {
      const at = now().getTime();
      const expired = (await listJobsNamed(database, MAIL_JOB))
        .filter((job) => {
          const parsed = MailPayloadSchema.safeParse(job.payload);
          return !parsed.success || new Date(parsed.data.expiresAt).getTime() <= at;
        })
        .map((job) => job.id);
      const deleted = await deleteJobsById(database, expired);
      if (deleted > 0) log("info", `${deleted} queued messages passed their time and were deleted`);
      if (transport !== null) await recordSiteNotices(session(), UNCONFIGURED_SOURCE, []);
      return deleted;
    },
  };
}
