import { writeFileSync } from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";

/**
 * A minimal zip writer for tests: each entry's name, data, method and
 * attributes as given, so a test can build what a hostile zip holds (a
 * symlink, a FIFO, a backslash in a name, a lying size).
 */
export interface FixtureEntry {
  name: string;
  data?: string | Buffer;
  /** Store (0) or deflate (8, the default). */
  method?: 0 | 8;
  /** Unix mode with its type bits, e.g. 0o120777 for a symlink. Default: a regular file or folder. */
  mode?: number;
  /** The uncompressed size the headers declare; the real one by default. */
  declaredSize?: number;
  /** General purpose flags, e.g. 0x1 (encrypted). UTF-8 (0x800) is always set. */
  flags?: number;
}

export function zipBuffer(entries: readonly FixtureEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? "", "utf8");
    const method = entry.method ?? 8;
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);
    const size = entry.declaredSize ?? raw.length;
    const flags = 0x800 | (entry.flags ?? 0);
    const directory = entry.name.endsWith("/");
    const mode = entry.mode ?? (directory ? 0o040755 : 0o100644);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    // Made by Unix (3), so the mode is in the high half of the external attributes.
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(((mode << 16) | (directory ? 0x10 : 0)) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

export function writeZip(path: string, entries: readonly FixtureEntry[]): string {
  writeFileSync(path, zipBuffer(entries));
  return path;
}
