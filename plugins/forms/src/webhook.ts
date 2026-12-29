/**
 * The webhook's headers. A receiver checks, in order: the timestamp is within
 * a few minutes of now; the delivery id was not seen before (a job runs at
 * least once, so a delivery may come twice); the signature is the HMAC-SHA256
 * of `${timestamp}.${body}` with the webhook secret, in hex. These are the
 * names and the format `verifyHmac` and `replay` of an incoming webhook check.
 */
export const WEBHOOK_HEADERS = {
  delivery: "x-cms-delivery",
  timestamp: "x-cms-timestamp",
  signature: "x-cms-signature",
} as const;

/** A submission as the webhook sends it. */
export interface WebhookPayload {
  readonly id: string;
  readonly form: { readonly id: string; readonly title: string };
  readonly submittedAt: string;
  readonly fields: readonly {
    readonly id: string;
    readonly label: string;
    readonly type: string;
    readonly value: unknown;
  }[];
  readonly consent: { readonly text: string; readonly at: string } | null;
}

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** The HMAC-SHA256 of `${timestamp}.${body}` with the secret, in hex. */
export async function signature(secret: string, timestamp: string, body: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`)));
}

/**
 * A signed delivery: its body and headers. The delivery id is the
 * submission's, the same on every retry; the timestamp is the attempt's.
 */
export async function signedDelivery(
  payload: WebhookPayload,
  secret: string,
  now: Date,
): Promise<{ body: string; headers: Record<string, string> }> {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return {
    body,
    headers: {
      "content-type": "application/json",
      [WEBHOOK_HEADERS.delivery]: payload.id,
      [WEBHOOK_HEADERS.timestamp]: timestamp,
      [WEBHOOK_HEADERS.signature]: `sha256=${await signature(secret, timestamp, body)}`,
    },
  };
}

/** A new webhook secret: 32 random bytes, in hex. */
export function newSecret(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
}
