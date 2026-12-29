import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";

/**
 * Reads a `.tar.gz` written by `createTarWriter` (ADR 0060) as a stream, with
 * the rules of a package zip: regular files and folders only (a pax header
 * may give their path and size), no absolute path, no `..`, no empty or `.`
 * segment, and limits. Anything else, a damaged gzip or an archive that ends
 * before its end blocks, is refused. A file's body must be read whole before
 * the next entry.
 */

const BLOCK = 512;
export const TAR_MAX_ENTRIES = 1_000_000;
export const TAR_MAX_PATH_BYTES = 1024;
const PAX_MAX_BYTES = 64 * 1024;

export class ArchiveRefused extends Error {}

export interface TarEntry {
  path: string;
  folder: boolean;
  size: number;
  /** A file's bytes; empty for a folder. */
  body: AsyncIterable<Uint8Array>;
}

/** Bytes from a stream, read by exact counts. */
class Reader {
  private chunks: Buffer[] = [];
  private buffered = 0;
  private readonly source: AsyncIterator<Buffer>;
  private done = false;
  constructor(source: AsyncIterable<Buffer>) {
    this.source = source[Symbol.asyncIterator]();
  }
  private async fill(count: number): Promise<boolean> {
    while (this.buffered < count && !this.done) {
      let next: IteratorResult<Buffer>;
      try {
        next = await this.source.next();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new ArchiveRefused(`The archive is damaged: ${reason}`);
      }
      if (next.done === true) this.done = true;
      else {
        this.chunks.push(next.value);
        this.buffered += next.value.length;
      }
    }
    return this.buffered >= count;
  }
  /** Exactly `count` bytes; fails when the archive ends first. */
  async exact(count: number): Promise<Buffer> {
    if (!(await this.fill(count))) throw new ArchiveRefused("The archive is truncated");
    return this.take(count);
  }
  /** Up to `count` bytes, at least one; fails when the archive ends first. */
  async some(count: number): Promise<Buffer> {
    if (!(await this.fill(1))) throw new ArchiveRefused("The archive is truncated");
    return this.take(Math.min(count, this.buffered));
  }
  private take(count: number): Buffer {
    const all = this.chunks.length === 1 ? (this.chunks[0] as Buffer) : Buffer.concat(this.chunks);
    const out = all.subarray(0, count);
    const rest = all.subarray(count);
    this.chunks = rest.length > 0 ? [rest] : [];
    this.buffered = rest.length;
    return out;
  }
}

function text(block: Buffer, offset: number, width: number): string {
  const field = block.subarray(offset, offset + width);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? width : end).toString("utf8");
}

function octal(block: Buffer, offset: number, width: number): number {
  const value = text(block, offset, width).trim();
  if (!/^[0-7]*$/.test(value)) throw new ArchiveRefused("The archive has a damaged header");
  return value === "" ? 0 : Number.parseInt(value, 8);
}

function checksumOk(block: Buffer): boolean {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : (block[i] as number);
  return sum === octal(block, 148, 8);
}

function parsePax(bytes: Buffer): Map<string, string> {
  const records = new Map<string, string>();
  let at = 0;
  while (at < bytes.length) {
    const space = bytes.indexOf(0x20, at);
    if (space === -1) throw new ArchiveRefused("The archive has a damaged pax header");
    const length = Number.parseInt(bytes.subarray(at, space).toString("ascii"), 10);
    if (!Number.isInteger(length) || length <= 0 || at + length > bytes.length) {
      throw new ArchiveRefused("The archive has a damaged pax header");
    }
    const record = bytes.subarray(space + 1, at + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    if (equals === -1) throw new ArchiveRefused("The archive has a damaged pax header");
    records.set(record.slice(0, equals), record.slice(equals + 1));
    at += length;
  }
  return records;
}

/** A path as the archive may hold it: relative, `/` separated, nothing that climbs or hides. */
export function checkedArchivePath(path: string): string {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const segments = trimmed.split("/");
  if (
    trimmed === "" ||
    Buffer.byteLength(trimmed) > TAR_MAX_PATH_BYTES ||
    trimmed.startsWith("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    /^[a-zA-Z]:/.test(trimmed) ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new ArchiveRefused(
      `The archive holds a path that is not allowed: ${JSON.stringify(path)}`,
    );
  }
  return trimmed;
}

async function* nothing(): AsyncGenerator<Uint8Array> {}

/** The entries of a `.tar.gz`, in order. */
export async function* readTarGz(file: string): AsyncGenerator<TarEntry> {
  const reader = new Reader(createReadStream(file).pipe(createGunzip()));
  let pax: Map<string, string> | null = null;
  let count = 0;
  let pending: { left: number; finished: boolean } | null = null;
  for (;;) {
    if (pending !== null && !pending.finished) {
      throw new Error("A file's body must be read before the next entry");
    }
    const block = await reader.exact(BLOCK);
    if (block.every((byte) => byte === 0)) {
      const second = await reader.exact(BLOCK);
      if (!second.every((byte) => byte === 0)) {
        throw new ArchiveRefused("The archive has a damaged end");
      }
      return;
    }
    if (!checksumOk(block)) throw new ArchiveRefused("The archive has a damaged header");
    if (++count > TAR_MAX_ENTRIES) {
      throw new ArchiveRefused(`The archive has more than ${TAR_MAX_ENTRIES} entries`);
    }
    const type = text(block, 156, 1) || "0";
    let size = octal(block, 124, 12);
    if (type === "x") {
      if (size > PAX_MAX_BYTES) throw new ArchiveRefused("The archive has a pax header too large");
      pax = parsePax(await reader.exact(size));
      await reader.exact((BLOCK - (size % BLOCK)) % BLOCK);
      continue;
    }
    if (type !== "0" && type !== "5") {
      const what =
        type === "1" || type === "2" ? "a link" : `an entry of type ${JSON.stringify(type)}`;
      throw new ArchiveRefused(`The archive holds ${what}, which a backup never has`);
    }
    const prefix = text(block, 345, 155);
    const name = text(block, 0, 100);
    const rawPath = pax?.get("path") ?? (prefix === "" ? name : `${prefix}/${name}`);
    const paxSize = pax?.get("size");
    if (paxSize !== undefined) {
      if (!/^\d+$/.test(paxSize)) throw new ArchiveRefused("The archive has a damaged pax header");
      size = Number(paxSize);
    }
    pax = null;
    const path = checkedArchivePath(rawPath);
    if (type === "5") {
      yield { path, folder: true, size: 0, body: nothing() };
      continue;
    }
    const state = { left: size, finished: size === 0 };
    pending = state;
    const body = async function* (): AsyncGenerator<Uint8Array> {
      while (state.left > 0) {
        const chunk = await reader.some(Math.min(state.left, 1024 * 1024));
        state.left -= chunk.length;
        yield chunk;
      }
      await reader.exact((BLOCK - (size % BLOCK)) % BLOCK);
      state.finished = true;
    };
    yield { path, folder: false, size, body: body() };
  }
}
