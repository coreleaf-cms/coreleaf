import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import type { PluginFetchInit } from "@coreleaf/plugin-kit";
import { isPublicAddress } from "./network-address.ts";

/** An outgoing request's deadline, redirects included, unless it asks for less (ADR 0040). */
export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_TIMEOUT_MAX_MS = 30_000;
/** The most a response's body may hold, unless it asks for less. */
export const FETCH_MAX_BYTES = 5 * 1024 * 1024;
export const FETCH_MAX_BYTES_LIMIT = 20 * 1024 * 1024;
export const FETCH_MAX_REDIRECTS = 5;

/** Why an outgoing request was refused or failed; its message is plain English. */
export class OutgoingRequestError extends Error {
  readonly code: "refused" | "timeout" | "too_large" | "failed";
  constructor(code: OutgoingRequestError["code"], message: string) {
    super(message);
    this.name = "OutgoingRequestError";
    this.code = code;
  }
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface PluginFetchOptions {
  /** The plugin, for messages. */
  plugin: string;
  /**
   * The hosts its `http:fetch` declares: the only ones it reaches. Or the
   * host of a setting (ADR 0034), read for each request, which it reaches
   * over `https:` only; with no valid value it reaches nothing.
   */
  hosts: readonly string[] | { readonly setting: string; readonly host: () => string | null };
  /** DNS resolution; tests give their own. */
  resolve?: (host: string) => Promise<readonly ResolvedAddress[]>;
  /** Which resolved addresses may be reached: public ones only, but in tests. */
  allowAddress?: (address: string) => boolean;
}

const defaultResolve = async (host: string): Promise<readonly ResolvedAddress[]> =>
  (await dnsLookup(host, { all: true, verbatim: true })).map(({ address, family }) => ({
    address,
    family: family === 6 ? 6 : 4,
  }));

/** Headers a request may not set: the connection's own, and those the core sets. */
const HOP_HEADERS = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
/** Sent to the first host only: a redirect to another host drops them. */
const CREDENTIAL_HEADERS = ["authorization", "cookie"];

function clamp(value: number | undefined, fallback: number, max: number, what: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new OutgoingRequestError("refused", `${what} must be an integer from 1 to ${max}`);
  }
  return value;
}

/**
 * The `fetch` of a plugin with `http:fetch` (ADR 0040). It reaches only the
 * declared hosts, over `http:` or `https:`, and only public addresses: the
 * host is resolved, every address checked, and the connection pinned to the
 * checked one, so a DNS answer cannot change between the check and the
 * connection. Each redirect is checked again. The whole request has a
 * deadline, and its body a size limit. It does not retry: a plugin retries
 * with a job (ADR 0041).
 */
export function createPluginFetch(options: PluginFetchOptions) {
  const resolve = options.resolve ?? defaultResolve;
  const allowAddress = options.allowAddress ?? isPublicAddress;
  const declared = options.hosts;
  const fixed = Array.isArray(declared) ? new Set<string>(declared) : null;

  async function target(url: URL): Promise<ResolvedAddress> {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new OutgoingRequestError(
        "refused",
        `Only http: and https: URLs are fetched, not ${url.protocol}`,
      );
    }
    if (url.username !== "" || url.password !== "") {
      throw new OutgoingRequestError(
        "refused",
        "A URL with credentials is not fetched: send them in a header",
      );
    }
    const host = url.hostname.toLowerCase();
    if (fixed !== null) {
      if (!fixed.has(host)) {
        throw new OutgoingRequestError(
          "refused",
          `The plugin "${options.plugin}" may not reach ${host}: its http:fetch permission lists ${[...fixed].join(", ")}`,
        );
      }
    } else {
      const { setting, host: current } = declared as Exclude<
        PluginFetchOptions["hosts"],
        readonly string[]
      >;
      const allowed = current();
      if (allowed === null) {
        throw new OutgoingRequestError(
          "refused",
          `The plugin "${options.plugin}" may not reach ${host}: its setting ${setting} holds no address`,
        );
      }
      if (host !== allowed) {
        throw new OutgoingRequestError(
          "refused",
          `The plugin "${options.plugin}" may not reach ${host}: its http:fetch permission takes the host of its setting ${setting}, ${allowed}`,
        );
      }
      if (url.protocol !== "https:") {
        throw new OutgoingRequestError(
          "refused",
          `The plugin "${options.plugin}" reaches the host of its setting ${setting} over https: only`,
        );
      }
    }
    let addresses: readonly ResolvedAddress[];
    try {
      addresses = await resolve(host);
    } catch {
      throw new OutgoingRequestError("failed", `${host} could not be resolved`);
    }
    // Every answer is checked: one private address refuses the host, so a
    // name cannot mix a public address with an internal one.
    const refused = addresses.find(({ address }) => !allowAddress(address));
    if (refused !== undefined || addresses.length === 0) {
      throw new OutgoingRequestError(
        "refused",
        `${host} resolves to ${refused?.address ?? "no address"}, which is not a public address`,
      );
    }
    return addresses[0] as ResolvedAddress;
  }

  function send(
    url: URL,
    pinned: ResolvedAddress,
    method: string,
    headers: OutgoingHttpHeaders,
    body: Uint8Array | undefined,
    signal: AbortSignal,
  ): Promise<IncomingMessage> {
    // The connection uses the checked address, never a second resolution.
    const lookup: LookupFunction = (_host, lookupOptions, callback) => {
      if ((lookupOptions as { all?: boolean }).all === true) {
        (callback as (error: null, addresses: ResolvedAddress[]) => void)(null, [pinned]);
      } else {
        callback(null, pinned.address, pinned.family);
      }
    };
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    return new Promise((resolvePromise, reject) => {
      const outgoing = request(
        url,
        {
          method,
          headers: body === undefined ? headers : { ...headers, "content-length": body.byteLength },
          lookup,
          signal,
          servername: url.hostname,
          agent: false,
        },
        resolvePromise,
      );
      outgoing.on("error", reject);
      outgoing.end(body);
    });
  }

  async function read(
    response: IncomingMessage,
    maxBytes: number,
    host: string,
  ): Promise<Buffer<ArrayBuffer>> {
    const declared = Number(response.headers["content-length"]);
    if (Number.isFinite(declared) && declared > maxBytes) {
      response.destroy();
      throw new OutgoingRequestError(
        "too_large",
        `The answer of ${host} is over ${maxBytes} bytes`,
      );
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += (chunk as Buffer).byteLength;
      if (size > maxBytes) {
        response.destroy();
        throw new OutgoingRequestError(
          "too_large",
          `The answer of ${host} is over ${maxBytes} bytes`,
        );
      }
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
  }

  return async function pluginFetch(
    input: string | URL,
    init: PluginFetchInit = {},
  ): Promise<Response> {
    const timeoutMs = clamp(init.timeoutMs, FETCH_TIMEOUT_MS, FETCH_TIMEOUT_MAX_MS, "timeoutMs");
    const maxBytes = clamp(init.maxBytes, FETCH_MAX_BYTES, FETCH_MAX_BYTES_LIMIT, "maxBytes");
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = init.signal === undefined ? deadline : AbortSignal.any([deadline, init.signal]);
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      throw new OutgoingRequestError("refused", "Not a URL");
    }
    let method = (init.method ?? "GET").toUpperCase();
    let body = typeof init.body === "string" ? new TextEncoder().encode(init.body) : init.body;
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(init.headers ?? {})) {
      const key = name.toLowerCase();
      if (!HOP_HEADERS.has(key)) headers[key] = value;
    }
    const firstHost = url.hostname.toLowerCase();

    try {
      for (let redirects = 0; ; redirects += 1) {
        const pinned = await target(url);
        const response = await send(url, pinned, method, headers, body, signal);
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && status !== 304 && location !== undefined) {
          response.resume();
          if (redirects >= FETCH_MAX_REDIRECTS) {
            throw new OutgoingRequestError("failed", `More than ${FETCH_MAX_REDIRECTS} redirects`);
          }
          url = new URL(location, url);
          if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
            method = "GET";
            body = undefined;
            delete headers["content-type"];
          }
          if (url.hostname.toLowerCase() !== firstHost) {
            for (const name of CREDENTIAL_HEADERS) delete headers[name];
          }
          continue;
        }
        const bytes = await read(response, maxBytes, url.hostname);
        const answer = new Headers();
        for (let i = 0; i + 1 < response.rawHeaders.length; i += 2) {
          try {
            answer.append(response.rawHeaders[i] as string, response.rawHeaders[i + 1] as string);
          } catch {
            // A header the Fetch API refuses is dropped.
          }
        }
        const empty = status === 204 || status === 205 || status === 304 || method === "HEAD";
        return new Response(empty ? null : bytes, {
          status,
          statusText: response.statusMessage ?? "",
          headers: answer,
        });
      }
    } catch (error) {
      if (error instanceof OutgoingRequestError) throw error;
      if (deadline.aborted) {
        throw new OutgoingRequestError(
          "timeout",
          `${url.hostname} did not answer within ${timeoutMs / 1000} s`,
        );
      }
      if (signal.aborted) throw new OutgoingRequestError("failed", "The request was aborted");
      throw new OutgoingRequestError(
        "failed",
        `The request to ${url.hostname} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
}
