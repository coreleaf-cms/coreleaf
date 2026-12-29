import { z } from "zod";
import type { PluginContext } from "./plugin.ts";

/** A webhook's body limit unless it declares less (ADR 0040). */
export const WEBHOOK_MAX_BYTES = 256 * 1024;
export const WEBHOOK_MAX_BYTES_LIMIT = 1024 * 1024;
/** Requests per source and webhook in a window, unless it declares otherwise. */
export const WEBHOOK_RATE_LIMIT = { max: 60, windowMs: 60_000 } as const;
/** How far a request's timestamp may be from now, and how long its id is remembered. */
export const WEBHOOK_REPLAY_WINDOW_MS = 5 * 60_000;

/** What a webhook's handler gets: the body as sent, to check its signature first. */
export interface PluginWebhookRequest {
  /** The body's bytes, exactly as sent. */
  readonly rawBody: Uint8Array;
  /** The body as UTF-8 text. */
  text(): string;
  /** The body parsed as JSON; throws a 400 when it is not JSON. */
  json(): unknown;
  /** Header names in lowercase. */
  readonly headers: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  /**
   * Whether `signature` is the HMAC of the payload (the raw body by
   * default) with `secret`, compared in constant time by the core. A
   * malformed signature is `false`, never a throw.
   */
  verifyHmac(options: VerifyHmacOptions): boolean;
}

/**
 * What it answers: a 2xx status (204 by default, 200 with a body), or a
 * 4xx one such as 401 for a bad signature, and an optional JSON body. A
 * throw is a 500.
 */
export interface PluginWebhookAnswer {
  readonly status?: number;
  readonly body?: unknown;
}

/**
 * Replay protection (ADR 0040): the headers carrying the request's time and
 * its id. A request whose time is outside the window, or whose id was seen
 * within it, is refused before the handler runs.
 */
export interface PluginWebhookReplay {
  /** The header with the time it was sent: Unix seconds, milliseconds or an ISO date. */
  readonly timestamp: string;
  /** The header with its unique id. */
  readonly id: string;
  /** 5 minutes by default, at most an hour. */
  readonly windowMs?: number;
}

/**
 * An incoming webhook (ADR 0040), served at
 * `POST /api/plugins/<package name>/webhooks/<path>` without a session or
 * an origin check. Needs `webhooks:incoming`. Check its signature with
 * `request.verifyHmac` before trusting anything in it.
 */
export interface PluginWebhook {
  readonly path: string;
  readonly summary: string;
  /** Its body limit: 256 KB by default, at most 1 MB. */
  readonly maxBytes?: number;
  /** Requests per source in a window: 60 a minute by default. Counted per process. */
  readonly rateLimit?: { readonly max: number; readonly windowMs: number };
  readonly replay?: PluginWebhookReplay;
  handler(
    request: PluginWebhookRequest,
    context: PluginContext,
  ): PluginWebhookAnswer | undefined | Promise<PluginWebhookAnswer | undefined>;
}

const HeaderNameSchema = z
  .string()
  .regex(/^[a-z0-9-]+$/, "Use a header name in lowercase, such as x-signature")
  .max(100);

export const PluginWebhookSchema = z.strictObject({
  path: z
    .string()
    .regex(
      /^(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+$/,
      "Use lowercase segments, such as /stripe or /payments/stripe",
    )
    .max(200),
  summary: z.string().min(1).max(200),
  maxBytes: z.int().min(1).max(WEBHOOK_MAX_BYTES_LIMIT).optional(),
  rateLimit: z
    .strictObject({ max: z.int().min(1).max(10_000), windowMs: z.int().min(1000).max(3_600_000) })
    .optional(),
  replay: z
    .strictObject({
      timestamp: HeaderNameSchema,
      id: HeaderNameSchema,
      windowMs: z.int().min(1000).max(3_600_000).optional(),
    })
    .optional(),
  handler: z.custom<PluginWebhook["handler"]>((value) => typeof value === "function", {
    message: "Expected a function",
  }),
});

export const PluginWebhooksSchema = z
  .array(PluginWebhookSchema)
  .max(32)
  .refine((list) => new Set(list.map((hook) => hook.path)).size === list.length, {
    message: "A webhook path is declared twice",
  });

/** Declares a webhook; frozen, like a route. */
export function pluginWebhook(webhook: PluginWebhook): PluginWebhook {
  return Object.freeze({ ...webhook });
}

export interface VerifyHmacOptions {
  /** `sha256` by default. */
  readonly algorithm?: "sha256" | "sha384" | "sha512" | "sha1";
  readonly secret: string | Uint8Array;
  /** The signature sent, without any prefix such as `sha256=`. */
  readonly signature: string;
  /** How the signature is written: `hex` by default. */
  readonly encoding?: "hex" | "base64" | "base64url";
  /**
   * What was signed: the raw body by default, or a string the sender
   * documents (such as `${timestamp}.${body}`).
   */
  readonly payload?: string | Uint8Array;
}
