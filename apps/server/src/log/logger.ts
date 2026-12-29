import { isIP } from "node:net";

/**
 * The server's log (ADR 0055): one JSON object per line on stdout in
 * production, a readable line in development. No dependency.
 */

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** What the server logs through; tests pass mocks. */
export interface Logger {
  info(message: string, details?: unknown): void;
  warn(message: string, details?: unknown): void;
  /** Unexpected errors. Default: `console.error`. */
  error?(message: string, error: unknown): void;
  /**
   * The web installer's link, at `warn`: the one line that keeps a secret on
   * purpose (ADR 0055), its setup token. Without it, `warn` writes the line.
   */
  installLink?(message: string): void;
}

/** One request, as the access log records it: never its query, headers nor body. */
export interface RequestEntry {
  method: string;
  /** The path without its query string. */
  path: string;
  status: number;
  /** Milliseconds from the first middleware to the response. */
  ms: number;
  /** The client's address, already truncated unless the site asked for it whole. */
  ip: string | undefined;
}

export interface StructuredLogger extends Logger {
  debug(message: string, details?: unknown): void;
  error(message: string, error: unknown): void;
  installLink(message: string): void;
  request(entry: RequestEntry): void;
}

export interface LoggerOptions {
  /** The least severe level written. Default: `info`. */
  level?: LogLevel | undefined;
  /** `json` in production, `text` in development. */
  format: "json" | "text";
  /** Where a line goes. Default: stdout. */
  write?: ((line: string) => void) | undefined;
  now?: (() => Date) | undefined;
}

export const REDACTED = "[redacted]";

/**
 * Keys whose values never reach the log, at any depth: cookies, credentials,
 * secrets and bodies (ADR 0055).
 */
const SECRET_KEY =
  /cookie|authorization|password|passwd|secret|token|api[-_]?key|credential|session|signature|private[-_]?key|^body$|^payload$/i;

/** A value with every secret key replaced, its errors made plain, and cycles cut. */
export function redact(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      ...(value.stack !== undefined && { stack: redactText(value.stack) }),
    };
  }
  if (typeof value === "string") return redactText(value);
  if (typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  if (value instanceof Headers) {
    return redact(Object.fromEntries(value), seen);
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, seen));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEY.test(key) ? REDACTED : redact(item, seen),
    ]),
  );
}

/** Credentials that may sit inside text: `Bearer …`, `Basic …`, and `key=value` pairs of secret keys. */
function redactText(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, `$1 ${REDACTED}`)
    .replace(
      /\b(password|passwd|secret|token|api[-_]?key|session)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi,
      `$1$2${REDACTED}`,
    );
}

/**
 * An address as the log keeps it (ADR 0055): IPv4 to its /24 and IPv6 to its
 * /48, since a whole address is personal data. `whole` keeps it, for
 * debugging (`CMS_LOG_FULL_IP=1`). Anything that is not an IP passes.
 */
export function logAddress(address: string | undefined, whole = false): string | undefined {
  if (address === undefined || whole) return address;
  const kind = isIP(address);
  if (kind === 4) return `${address.split(".").slice(0, 3).join(".")}.0/24`;
  if (kind !== 6) return address;
  const [head = "", tail] = (address.split("%")[0] ?? address).split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups
    .slice(0, 3)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":")}::/48`;
}

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(options: LoggerOptions): StructuredLogger {
  const least = RANK[options.level ?? "info"];
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`));
  const now = options.now ?? (() => new Date());

  function emit(
    level: LogLevel,
    message: string,
    fields: Record<string, unknown>,
    keepMessage = false,
  ): void {
    if (RANK[level] < least) return;
    const safe = redact(fields) as Record<string, unknown>;
    const text = keepMessage ? message : redactText(message);
    if (options.format === "json") {
      write(JSON.stringify({ time: now().toISOString(), level, msg: text, ...safe }));
      return;
    }
    const extra = Object.keys(safe).length === 0 ? "" : ` ${JSON.stringify(safe)}`;
    write(`${level.toUpperCase().padEnd(5)} ${text}${extra}`);
  }

  const withDetails = (details: unknown): Record<string, unknown> =>
    details === undefined ? {} : { details };

  return {
    debug: (message, details) => emit("debug", message, withDetails(details)),
    info: (message, details) => emit("info", message, withDetails(details)),
    warn: (message, details) => emit("warn", message, withDetails(details)),
    error: (message, error) => emit("error", message, error === undefined ? {} : { error }),
    // A one-use token that expires in an hour and exists only while the site
    // has no user: the person installing it reads it here (ADR 0024).
    installLink: (message) => emit("warn", message, {}, true),
    request: (entry) =>
      emit(entry.status >= 500 ? "error" : entry.status >= 400 ? "warn" : "info", "request", {
        ...entry,
      }),
  };
}
