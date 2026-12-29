import { AwsClient } from "aws4fetch";
import { assertStorageKey, type StorageDriver, verified, webStreamOf } from "./storage.ts";

/** An S3-compatible storage (ADR 0023): AWS, Cloudflare R2, DigitalOcean Spaces, MinIO. */
export interface S3StorageOptions {
  /** The stable id of the configuration; media record `s3:<id>`. */
  id: string;
  /** `https://s3.eu-west-1.amazonaws.com`; without the bucket. */
  endpoint: string;
  region: string;
  bucket: string;
  /** `endpoint/bucket/key` instead of `bucket.endpoint/key`. */
  forcePathStyle?: boolean | undefined;
  /** A folder inside the bucket, without leading or trailing `/`. */
  prefix?: string | undefined;
  /** Where the bucket's files are public, for the URLs of media; its root, not the prefix. */
  publicBaseUrl?: string | undefined;
  accessKeyId: string;
  secretAccessKey: string;
}

/** A request to the storage that failed, with S3's error code when it gave one. */
export class StorageRequestError extends Error {
  readonly status: number;
  readonly s3Code: string | null;

  constructor(action: string, key: string, status: number, s3Code: string | null) {
    super(
      `Could not ${action} "${key}" in the storage: HTTP ${status}${s3Code === null ? "" : ` ${s3Code}`}`,
    );
    this.name = "StorageRequestError";
    this.status = status;
    this.s3Code = s3Code;
  }
}

/** Files never change under a key (it holds the media id), as for `/media/*`. */
const CACHE_CONTROL = "public, max-age=31536000, immutable";

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export function createS3Storage(options: S3StorageOptions): StorageDriver {
  const endpoint = new URL(options.endpoint);
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  const prefix = options.prefix === undefined || options.prefix === "" ? "" : `${options.prefix}/`;
  const credentials = {
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    service: "s3",
    region: options.region,
  };
  // Reads and deletes can be repeated; a put streams its body once.
  const reads = new AwsClient({ ...credentials, retries: 3 });
  const writes = new AwsClient({ ...credentials, retries: 0 });
  const publicBase = options.publicBaseUrl?.replace(/\/+$/, "");

  function urlOf(key: string): string {
    assertStorageKey(key);
    const path = encodePath(`${prefix}${key}`);
    return options.forcePathStyle === true
      ? `${endpoint.origin}${basePath}/${encodeURIComponent(options.bucket)}/${path}`
      : `${endpoint.protocol}//${options.bucket}.${endpoint.host}${basePath}/${path}`;
  }

  async function failure(action: string, key: string, response: Response): Promise<never> {
    const text = await response.text().catch(() => "");
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? null;
    throw new StorageRequestError(action, key, response.status, code);
  }

  return {
    id: `s3:${options.id}`,

    ...(publicBase !== undefined && {
      publicUrl: (key: string) => {
        assertStorageKey(key);
        return `${publicBase}/${encodePath(`${prefix}${key}`)}`;
      },
    }),

    async put(key, body, put) {
      const url = urlOf(key);
      const headers: Record<string, string> = {
        "content-length": String(put.size),
        "content-type": put.contentType,
        "cache-control": CACHE_CONTROL,
        // The payload is signed with the hash already computed, not read twice.
        "x-amz-content-sha256": put.sha256.toLowerCase(),
      };
      if (put.contentDisposition !== undefined) {
        headers["content-disposition"] = put.contentDisposition;
      }
      const init: RequestInit & { duplex: "half" } = {
        method: "PUT",
        headers,
        body: webStreamOf(verified(body, put)),
        duplex: "half",
      };
      const response = await writes.fetch(url, init);
      if (!response.ok) await failure("store", key, response);
      await response.body?.cancel();
    },

    async get(key) {
      const response = await reads.fetch(urlOf(key), { method: "GET" });
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok || response.body === null) return failure("read", key, response);
      return response.body;
    },

    async delete(key) {
      const response = await reads.fetch(urlOf(key), { method: "DELETE" });
      if (!response.ok && response.status !== 404) await failure("delete", key, response);
      await response.body?.cancel();
    },

    async exists(key) {
      const response = await reads.fetch(urlOf(key), { method: "HEAD" });
      await response.body?.cancel();
      if (response.status === 404) return false;
      if (!response.ok) return failure("check", key, response);
      return true;
    },

    async size(key) {
      const response = await reads.fetch(urlOf(key), { method: "HEAD" });
      await response.body?.cancel();
      if (response.status === 404) return null;
      if (!response.ok) return failure("check", key, response);
      const length = Number(response.headers.get("content-length"));
      return Number.isSafeInteger(length) && length >= 0 ? length : null;
    },
  };
}
