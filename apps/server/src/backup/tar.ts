import { createHash } from "node:crypto";
import { once } from "node:events";
import { closeSync, createWriteStream, openSync, rmSync, type WriteStream } from "node:fs";
import { createGzip, type Gzip } from "node:zlib";

/**
 * A `.tar.gz` written as a stream (ADR 0060): POSIX ustar headers, with a pax
 * header before an entry whose path is long, not ASCII, or whose size does
 * not fit ustar's 11 octal digits. Any `tar` opens it. Only regular files
 * and folders are written; every entry has mode 644 or 755 and the date of
 * the archive.
 */

const BLOCK = 512;
const USTAR_NAME = 100;
const USTAR_PREFIX = 155;
const USTAR_MAX_SIZE = 0o77777777777;

export interface TarFile {
  /** The path inside the archive, with `/` separators. */
  path: string;
  /** The exact number of bytes `body` yields. */
  size: number;
  body: AsyncIterable<Uint8Array> | Uint8Array;
}

export interface TarWriter {
  /** Writes a file; returns the SHA-256 of its bytes. Fails when they are not `size` bytes. */
  file(entry: TarFile): Promise<string>;
  folder(path: string): Promise<void>;
  /** Ends the archive and closes the file. */
  finish(): Promise<void>;
  /** Stops writing and deletes the file. */
  abort(): void;
}

const encoder = new TextEncoder();

function octal(value: number, width: number): string {
  return `${value.toString(8).padStart(width - 1, "0")}\0`;
}

function put(header: Uint8Array, text: string, offset: number, width: number): void {
  const bytes = encoder.encode(text);
  if (bytes.length > width) throw new Error(`"${text}" does not fit a tar header field`);
  header.set(bytes, offset);
}

function isAscii(text: string): boolean {
  return /^[\x20-\x7e]*$/.test(text);
}

/** A ustar path: in `name`, or split at a `/` into `prefix` and `name`; `null` when it fits neither. */
function ustarPath(path: string): { name: string; prefix: string } | null {
  if (!isAscii(path)) return null;
  if (path.length <= USTAR_NAME) return { name: path, prefix: "" };
  for (let cut = path.indexOf("/"); cut !== -1; cut = path.indexOf("/", cut + 1)) {
    const prefix = path.slice(0, cut);
    const name = path.slice(cut + 1);
    if (prefix.length <= USTAR_PREFIX && name.length <= USTAR_NAME && name.length > 0) {
      return { name, prefix };
    }
  }
  return null;
}

function header(
  name: string,
  prefix: string,
  size: number,
  type: "0" | "5" | "x",
  mode: number,
  mtime: number,
): Uint8Array {
  const block = new Uint8Array(BLOCK);
  put(block, name, 0, USTAR_NAME);
  put(block, octal(mode, 8), 100, 8);
  put(block, octal(0, 8), 108, 8);
  put(block, octal(0, 8), 116, 8);
  put(block, octal(size, 12), 124, 12);
  put(block, octal(mtime, 12), 136, 12);
  put(block, "        ", 148, 8);
  put(block, type, 156, 1);
  put(block, "ustar\0", 257, 6);
  put(block, "00", 263, 2);
  put(block, prefix, 345, USTAR_PREFIX);
  const sum = block.reduce((total, byte) => total + byte, 0);
  put(block, `${sum.toString(8).padStart(6, "0")}\0 `, 148, 8);
  return block;
}

/** One pax record, `<length> <key>=<value>\n`, where the length counts itself. */
function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  const bodyBytes = encoder.encode(body).length;
  let length = bodyBytes + 1;
  while (length !== bodyBytes + String(length).length) length = bodyBytes + String(length).length;
  return `${length}${body}`;
}

const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

/** Writes a `.tar.gz` to `file`, created new with mode 600. */
export function createTarWriter(file: string, date: Date): TarWriter {
  closeSync(openSync(file, "wx", 0o600));
  const out: WriteStream = createWriteStream(file, { flags: "r+", mode: 0o600 });
  const gzip: Gzip = createGzip({ level: 6 });
  gzip.pipe(out);
  const mtime = Math.floor(date.getTime() / 1000);
  let failed: Error | null = null;
  const fail = (error: Error) => {
    failed ??= error;
  };
  gzip.on("error", fail);
  out.on("error", fail);

  async function write(bytes: Uint8Array): Promise<void> {
    if (failed !== null) throw failed;
    if (!gzip.write(bytes)) await once(gzip, "drain");
    if (failed !== null) throw failed;
  }

  async function entry(path: string, size: number, type: "0" | "5", mode: number): Promise<void> {
    const fits = ustarPath(path);
    if (fits === null || size > USTAR_MAX_SIZE) {
      let records = paxRecord("path", path);
      if (size > USTAR_MAX_SIZE) records += paxRecord("size", String(size));
      const pax = encoder.encode(records);
      await write(header("PaxHeader", "", pax.length, "x", 0o644, mtime));
      await write(pax);
      await write(new Uint8Array(padding(pax.length)));
    }
    // A reader of pax takes the path from the pax header; this name is for the others.
    const short = fits ?? { name: type === "5" ? "pax-folder/" : "pax-file", prefix: "" };
    await write(
      header(short.name, short.prefix, size > USTAR_MAX_SIZE ? 0 : size, type, mode, mtime),
    );
  }

  return {
    async file({ path, size, body }) {
      await entry(path, size, "0", 0o644);
      const hash = createHash("sha256");
      let written = 0;
      const chunks = body instanceof Uint8Array ? [body] : body;
      for await (const chunk of chunks) {
        written += chunk.length;
        if (written > size) throw new Error(`${path} grew while it was copied`);
        hash.update(chunk);
        await write(chunk);
      }
      if (written !== size) throw new Error(`${path} changed while it was copied`);
      await write(new Uint8Array(padding(size)));
      return hash.digest("hex");
    },
    async folder(path) {
      await entry(path.endsWith("/") ? path : `${path}/`, 0, "5", 0o755);
    },
    async finish() {
      await write(new Uint8Array(BLOCK * 2));
      gzip.end();
      await once(out, "close");
      if (failed !== null) throw failed;
    },
    abort() {
      gzip.destroy();
      out.destroy();
      rmSync(file, { force: true });
    },
  };
}
