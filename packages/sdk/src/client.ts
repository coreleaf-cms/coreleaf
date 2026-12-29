import type { z } from "zod";
import { ErrorBodySchema, type Issue } from "./errors.ts";
import {
  type BodySpec,
  type FormBodySpec,
  isFormBody,
  type ResponseOf,
  type ResponseSpec,
  type RouteContract,
} from "./route.ts";

type Schema = z.ZodType;

/** Codes of errors the client finds itself, with no answer from the API to report. */
export const CLIENT_ERROR_CODES = ["network", "invalid_response", "unknown"] as const;

/**
 * A failed call: an error response of the API (ADR 0017), or one of
 * `CLIENT_ERROR_CODES` (`status` is 0 when no response arrived).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: readonly Issue[];
  readonly details: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    extra: { issues?: readonly Issue[] | undefined; details?: unknown; cause?: unknown } = {},
  ) {
    super(message, { cause: extra.cause });
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.issues = extra.issues ?? [];
    this.details = extra.details;
  }
}

/** The bytes of an upload. */
export type BinaryBody = Blob | ArrayBuffer | Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>;

type NoInput = unknown;
type ParamsInput<P> = P extends Schema ? { params: z.input<P> } : NoInput;
type QueryInput<Q> = Q extends Schema
  ? Record<never, never> extends z.input<Q>
    ? { query?: z.input<Q> }
    : { query: z.input<Q> }
  : NoInput;
type BodyInput<B> = B extends "binary"
  ? { body: BinaryBody; contentType: string }
  : B extends FormBodySpec<infer F>
    ? { body: z.input<F> }
    : B extends Schema
      ? { body: z.input<B> }
      : NoInput;

/** What a call sends: the inputs of the contract's schemas, before parsing. */
export type RequestInput<P, Q, B> = ParamsInput<P> &
  QueryInput<Q> &
  BodyInput<B> & { signal?: AbortSignal };

type InputArgs<P, Q, B> =
  Record<never, never> extends RequestInput<P, Q, B>
    ? [input?: RequestInput<P, Q, B>]
    : [input: RequestInput<P, Q, B>];

export interface ClientOptions {
  /** Origin and base path of the site: `https://example.com`. Default: the page's origin. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Default `same-origin`, which sends the session cookie of the admin. */
  credentials?: RequestInit["credentials"];
  headers?: Record<string, string>;
}

export interface Client {
  /** Calls a route of `api` and returns its response, checked against the contract. */
  request<
    P extends Schema | undefined,
    Q extends Schema | undefined,
    B extends BodySpec | undefined,
    R extends ResponseSpec,
  >(contract: RouteContract<P, Q, B, R>, ...input: InputArgs<P, Q, B>): Promise<ResponseOf<R>>;
  /** Sign-in and sign-out, served by Better Auth outside the contract (ADR 0014). */
  auth: {
    signIn(credentials: { email: string; password: string }): Promise<void>;
    signOut(): Promise<void>;
  };
}

/** Fills `:name` segments with the params, encoded. */
export function fillPath(path: string, params: Record<string, unknown> = {}): string {
  return path.replace(/:(\w+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined || value === null || value === "") {
      throw new TypeError(`Missing the path parameter "${name}" for ${path}`);
    }
    return encodeURIComponent(String(value));
  });
}

/** Lists are comma-separated except filter selections, which repeat their parameter. */
export function queryString(query: Record<string, unknown> = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (key.startsWith("filter.") && Array.isArray(value)) {
      for (const item of value) search.append(key, String(item));
    } else search.set(key, Array.isArray(value) ? value.map(String).join(",") : String(value));
  }
  const text = search.toString();
  return text === "" ? "" : `?${text}`;
}

async function readBody(res: Response): Promise<unknown> {
  return parseBody(await res.text());
}

function parseBody(text: string): unknown {
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Better Auth answers errors as `{ code?, message? }`, outside the API's shape. */
function looseError(body: unknown): { code?: string; message?: string } {
  if (typeof body !== "object" || body === null) return {};
  const { code, message } = body as { code?: unknown; message?: unknown };
  return {
    ...(typeof code === "string" && { code }),
    ...(typeof message === "string" && { message }),
  };
}

function errorOf(res: { status: number }, body: unknown, what: string): ApiError {
  const parsed = ErrorBodySchema.safeParse(body);
  if (parsed.success) {
    const { code, message, issues, details } = parsed.data.error;
    return new ApiError(res.status, code, message, { issues, details });
  }
  const loose = looseError(body);
  return new ApiError(
    res.status,
    loose.code ?? "unknown",
    loose.message ?? `${what} failed with ${res.status}`,
  );
}

/**
 * A JSON or empty response already received, checked like `request` does: an
 * `ApiError` when it failed or does not match the contract. For transports
 * other than `fetch`, such as `XMLHttpRequest` to follow an upload's progress.
 */
export function readResponse<
  P extends Schema | undefined,
  Q extends Schema | undefined,
  B extends BodySpec | undefined,
  R extends ResponseSpec,
>(contract: RouteContract<P, Q, B, R>, status: number, text: string): ResponseOf<R> {
  return checkedResponse(contract.response, status, text, `${contract.method} ${contract.path}`);
}

function checkedResponse<R extends ResponseSpec>(
  response: R,
  status: number,
  text: string,
  what: string,
): ResponseOf<R> {
  const body = parseBody(text);
  const ok = status >= 200 && status < 300;
  if (!ok) throw errorOf({ status }, body, what);
  if (response.kind === "file") {
    throw new ApiError(status, "invalid_response", `${what} answers a file, not JSON`);
  }
  if (response.kind === "empty") return undefined as ResponseOf<R>;
  const checked = response.schema.safeParse(body);
  if (!checked.success) {
    throw new ApiError(
      status,
      "invalid_response",
      `The response of ${what} does not match the contract: ${checked.error.message}`,
      { cause: checked.error },
    );
  }
  return checked.data as ResponseOf<R>;
}

/** A typed client of the API, on top of `fetch` (ADR 0021). */
export function createClient(options: ClientOptions = {}): Client {
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
  const credentials = options.credentials ?? "same-origin";

  async function send(method: string, path: string, init: RequestInit): Promise<Response> {
    const doFetch = options.fetch ?? globalThis.fetch;
    try {
      return await doFetch(`${baseUrl}${path}`, {
        ...init,
        method,
        credentials,
        headers: { accept: "application/json", ...options.headers, ...init.headers },
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new ApiError(0, "network", `${method} ${path} could not reach the server`, {
        cause: error,
      });
    }
  }

  async function postJson(path: string, body: unknown): Promise<void> {
    const res = await send("POST", path, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed = await readBody(res);
    if (!res.ok) throw errorOf(res, parsed, `POST ${path}`);
  }

  return {
    async request(contract, ...[input]) {
      const given = (input ?? {}) as {
        params?: Record<string, unknown>;
        query?: Record<string, unknown>;
        body?: unknown;
        contentType?: string;
        signal?: AbortSignal;
      };
      const path = fillPath(contract.path, given.params) + queryString(given.query);
      const what = `${contract.method} ${contract.path}`;
      const init: RequestInit = { headers: {} };
      if (given.signal !== undefined) init.signal = given.signal;
      if (contract.body === "binary") {
        init.headers = { "content-type": given.contentType ?? "application/octet-stream" };
        init.body = given.body as NonNullable<RequestInit["body"]>;
      } else if (isFormBody(contract.body)) {
        init.headers = { "content-type": "application/x-www-form-urlencoded" };
        init.body = new URLSearchParams({ [contract.body.field]: JSON.stringify(given.body) });
      } else if (contract.body !== undefined) {
        init.headers = { "content-type": "application/json" };
        init.body = JSON.stringify(given.body);
      }

      const res = await send(contract.method, path, init);
      const { response } = contract;
      if (response.kind === "file") {
        if (!res.ok) throw errorOf(res, await readBody(res), what);
        return res as ResponseOf<typeof response>;
      }
      return checkedResponse(response, res.status, await res.text(), what);
    },

    auth: {
      signIn: (credentials) => postJson("/api/auth/sign-in/email", credentials),
      signOut: () => postJson("/api/auth/sign-out", {}),
    },
  };
}
