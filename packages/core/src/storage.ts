import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { uuidv7 } from "@coreleaf/db";
import { ValidationError } from "./errors.ts";

/** Bytes as a stream: a Node `Readable`, a web `ReadableStream` or any async iterable. */
export type ByteSource = AsyncIterable<Uint8Array>;

/**
 * A web stream of bytes, for `fetch` and `Response` bodies. Not
 * `ReadableStream.from`: it is missing from the DOM types, which a package
 * that also loads Preact's types sees (the server, ADR 0005).
 */
export function webStreamOf(source: ByteSource): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done === true) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel(reason) {
      await iterator.return?.(reason);
    },
  });
}

/** What the media service already knows about a file when it stores it (ADR 0023). */
export interface PutOptions {
  /** Exact length of the body, in bytes. */
  size: number;
  /** SHA-256 of the body, in lowercase hex. */
  sha256: string;
  /** Stored with the object where the driver serves files itself (S3). */
  contentType: string;
  /** Likewise; the local driver ignores both, since `/media` sets them when serving. */
  contentDisposition?: string | undefined;
}

/**
 * Where media files live (ADR 0015, ADR 0023). Keys are relative paths with
 * `/` separators, chosen by the media service. Every driver passes the shared
 * suite of `storage-contract.test-suite.ts`.
 */
export interface StorageDriver {
  /**
   * Which storage this is, recorded in `cms_media.storage` for every file it
   * holds: `local`, or `s3:<id>` with the stable id of the configuration.
   */
  readonly id: string;
  /**
   * The public URL of a key, when files are served from another origin (a
   * bucket or a CDN); without it, files are served through `/media/*`.
   */
  publicUrl?(key: string): string;
  /**
   * Stores the bytes under the key. If the source fails midway, or its length
   * or SHA-256 differ from `options`, it fails and nothing is left behind.
   */
  put(key: string, body: ByteSource, options: PutOptions): Promise<void>;
  /** The stored bytes, or `null` if the key does not exist. */
  get(key: string): Promise<ByteSource | null>;
  /** Removes the key; a missing key is not an error. */
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  /** The stored size in bytes, or `null` if the key does not exist (ADR 0060). */
  size?(key: string): Promise<number | null>;
}

export interface LocalStorageOptions {
  /** Folder that holds every file; created when needed. */
  root: string;
}

/** Keys are relative, `/`-separated, without empty, `.` or `..` segments. */
export function assertStorageKey(key: string): void {
  const segments = key.split("/");
  const valid =
    key.length > 0 &&
    key.length <= 1024 &&
    !isAbsolute(key) &&
    !key.includes("\\") &&
    !key.includes("\0") &&
    segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
  if (!valid) throw ValidationError.at(["key"], `Invalid storage key: "${key}"`);
}

/** The body as declared in `options`: a different length or SHA-256 is an error. */
export class StorageIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageIntegrityError";
  }
}

/**
 * Passes the bytes through, failing as soon as they pass `size`, and at the
 * end when the length or the SHA-256 differ.
 */
export async function* verified(body: ByteSource, options: PutOptions): AsyncGenerator<Uint8Array> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > options.size) {
      throw new StorageIntegrityError(`The body is longer than the declared ${options.size} bytes`);
    }
    hash.update(chunk);
    yield chunk;
  }
  if (size !== options.size) {
    throw new StorageIntegrityError(`The body has ${size} bytes, not the declared ${options.size}`);
  }
  if (hash.digest("hex") !== options.sha256.toLowerCase()) {
    throw new StorageIntegrityError("The body does not match the declared SHA-256");
  }
}

/** Stores files under a folder of the local filesystem. */
export function createLocalStorage(options: LocalStorageOptions): StorageDriver {
  const root = resolve(options.root);

  function pathOf(key: string): string {
    assertStorageKey(key);
    const path = resolve(root, ...key.split("/"));
    // Defense in depth: the checks above already keep the path inside root.
    if (!path.startsWith(root + sep)) {
      throw ValidationError.at(["key"], `Invalid storage key: "${key}"`);
    }
    return path;
  }

  const missing = (error: unknown) => (error as { code?: unknown }).code === "ENOENT";

  return {
    id: "local",

    async put(key, body, options) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      // Write to a temporary file and rename it, so a failed upload never
      // leaves a partial file under the final key.
      const partial = `${path}.${uuidv7()}.part`;
      try {
        await pipeline(
          Readable.from(verified(body, options)),
          createWriteStream(partial, { flags: "wx" }),
        );
        await rename(partial, path);
      } catch (error) {
        await rm(partial, { force: true });
        throw error;
      }
    },

    async get(key) {
      const path = pathOf(key);
      try {
        if (!(await stat(path)).isFile()) return null;
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
      return createReadStream(path);
    },

    async delete(key) {
      await rm(pathOf(key), { force: true });
    },

    async exists(key) {
      try {
        return (await stat(pathOf(key))).isFile();
      } catch (error) {
        if (missing(error)) return false;
        throw error;
      }
    },

    async size(key) {
      try {
        const stats = await stat(pathOf(key));
        return stats.isFile() ? stats.size : null;
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
  };
}
