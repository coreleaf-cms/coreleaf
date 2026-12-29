import { createHash, randomBytes } from "node:crypto";
import { createReadStream, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  ConflictError,
  type ResolvedConfig,
  recordSiteNotices,
  type SiteNotice,
  type StorageDriver,
} from "@coreleaf/core";
import {
  acquireLease,
  type Database,
  readSetting,
  releaseLease,
  sessionOf,
  writeSetting,
} from "@coreleaf/db";
import { BACKUP_UPLOAD_MAX_BYTES } from "@coreleaf/schema";
import { z } from "zod";
import { type BackupSource, createBackup } from "./create.ts";

/** The scheduled backups' state: reset by a restore, never exported (ADR 0060). */
export const BACKUP_STATE_SETTING = "internal.backup.state";
/** This site's id in the bucket's paths: a restored site makes a new one. */
export const BACKUP_INSTANCE_SETTING = "internal.backup.instance";
/** The backups this site uploaded, the only ones its retention deletes. */
export const BACKUP_HISTORY_SETTING = "internal.backup.history";
/** Where the site's notices about backups are recorded. */
export const BACKUP_NOTICE_SOURCE = "backups";

const LEASE = "backup";
const LEASE_TTL_MS = 2 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
/** After a start, the pending backup waits: a restart loop never makes one each time. */
export const STARTUP_DELAY_MS = 3 * MINUTE;
/** A failed backup is tried again after 5 minutes, then 10, 20…, never later than its interval. */
const RETRY_BASE_MS = 5 * MINUTE;
/** How often the timer looks, at most: a changed clock or state is seen within the hour. */
const MAX_WAIT_MS = HOUR;

const StateSchema = z.object({
  lastAttemptAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastBytes: z.number().nullable(),
  failures: z.number().int().min(0),
});
export type BackupState = z.infer<typeof StateSchema>;

const HistorySchema = z.array(z.object({ key: z.string(), bytes: z.number(), at: z.string() }));

const EMPTY_STATE: BackupState = {
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastBytes: null,
  failures: 0,
};

/** `20261222T031500Z`: sortable, and the only form retention deletes. */
const stamp = (date: Date) =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const nameOf = (instance: string, date: Date) => `${instance}/cms-backup-${stamp(date)}.tar.gz`;
const ownKey = (instance: string, key: string) =>
  key.startsWith(`${instance}/`) && /^[0-9a-f]{12}\/cms-backup-\d{8}T\d{6}Z\.tar\.gz$/.test(key);

export interface ScheduledBackupsDeps {
  config: NonNullable<ResolvedConfig["backups"]>;
  database: Database;
  /** The backups' bucket. */
  storage: StorageDriver;
  /** What a backup reads, asked at each run. */
  source: () => Promise<BackupSource>;
  /** `<dataDir>/tmp`: the archive is written there, then uploaded and removed. */
  tmpDir: string;
  log: (message: string) => void;
  now?: (() => Date) | undefined;
  startupDelayMs?: number | undefined;
}

export interface BackupsView {
  everyHours: number;
  keep: number;
  includeBucketMedia: boolean;
  storage: string;
  running: boolean;
  state: BackupState;
  nextAt: string;
}

export interface ScheduledBackups {
  /** Starts the timer; the first look waits `STARTUP_DELAY_MS`. */
  start(): void;
  stop(): Promise<void>;
  /**
   * Makes a backup now. Throws `ConflictError` when one is running, here or
   * in another process. With `wait: false` it returns once the backup started.
   */
  run(options?: { wait?: boolean }): Promise<void>;
  view(): Promise<BackupsView>;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** The scheduled backups of a SQLite site (ADR 0060): a timer in the server's process. */
export function createScheduledBackups(deps: ScheduledBackupsDeps): ScheduledBackups {
  const now = deps.now ?? (() => new Date());
  const session = () => sessionOf(deps.database);
  let timer: NodeJS.Timeout | null = null;
  let current: Promise<void> | null = null;
  let stopped = false;

  async function readState(): Promise<BackupState> {
    const parsed = StateSchema.safeParse(await readSetting(session(), BACKUP_STATE_SETTING));
    return parsed.success ? parsed.data : EMPTY_STATE;
  }

  async function instance(): Promise<string> {
    const stored = await readSetting(session(), BACKUP_INSTANCE_SETTING);
    if (typeof stored === "string" && /^[0-9a-f]{12}$/.test(stored)) return stored;
    const made = randomBytes(6).toString("hex");
    await writeSetting(session(), BACKUP_INSTANCE_SETTING, made);
    return made;
  }

  function nextAt(state: BackupState): Date {
    const every = deps.config.everyHours * HOUR;
    if (state.failures > 0 && state.lastAttemptAt !== null) {
      const wait = Math.min(every, RETRY_BASE_MS * 2 ** Math.min(state.failures - 1, 20));
      return new Date(Date.parse(state.lastAttemptAt) + wait);
    }
    if (state.lastSuccessAt === null) return now();
    return new Date(Date.parse(state.lastSuccessAt) + every);
  }

  async function notice(notices: readonly SiteNotice[]) {
    await recordSiteNotices(session(), BACKUP_NOTICE_SOURCE, notices, deps.log);
  }

  async function work(owner: string): Promise<void> {
    const started = now();
    const state = await readState();
    await writeSetting(session(), BACKUP_STATE_SETTING, {
      ...state,
      lastAttemptAt: started.toISOString(),
    });
    mkdirSync(deps.tmpDir, { recursive: true });
    const file = join(deps.tmpDir, `scheduled-${randomBytes(6).toString("hex")}.tar.gz`);
    try {
      const id = await instance();
      const result = await createBackup(await deps.source(), {
        file,
        includeBucketMedia: deps.config.includeBucketMedia,
        now: () => started,
      });
      if (result.bytes > BACKUP_UPLOAD_MAX_BYTES) {
        throw new Error(
          `The backup is ${result.bytes} bytes, more than one upload takes (${BACKUP_UPLOAD_MAX_BYTES}): keep the media bucket out of it (includeBucketMedia: false), or back up with cms backup and copy the file yourself`,
        );
      }
      const key = nameOf(id, started);
      await deps.storage.put(key, createReadStream(file), {
        size: result.bytes,
        sha256: await sha256Of(file),
        contentType: "application/gzip",
      });
      // Older backups go only once the new one is in the bucket whole.
      const remote = (await deps.storage.size?.(key)) ?? null;
      if (remote !== result.bytes) {
        throw new Error(
          `The upload of ${key} is not complete: the bucket has ${remote ?? "nothing"} of ${result.bytes} bytes. No older backup was deleted.`,
        );
      }
      const parsed = HistorySchema.safeParse(await readSetting(session(), BACKUP_HISTORY_SETTING));
      const history = [
        ...(parsed.success ? parsed.data : []),
        { key, bytes: result.bytes, at: started.toISOString() },
      ].sort((a, b) => a.at.localeCompare(b.at));
      while (history.length > deps.config.keep) {
        const oldest = history[0];
        if (oldest === undefined) break;
        // Only this site's own backups, by their exact name: never another instance's.
        if (ownKey(id, oldest.key)) await deps.storage.delete(oldest.key);
        history.shift();
      }
      await writeSetting(session(), BACKUP_HISTORY_SETTING, history);
      await writeSetting(session(), BACKUP_STATE_SETTING, {
        lastAttemptAt: started.toISOString(),
        lastSuccessAt: started.toISOString(),
        lastError: null,
        lastBytes: result.bytes,
        failures: 0,
      } satisfies BackupState);
      await notice([]);
      deps.log(`Backed up the site to ${deps.storage.id} as ${key} (${result.bytes} bytes)`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeSetting(session(), BACKUP_STATE_SETTING, {
        ...state,
        lastAttemptAt: started.toISOString(),
        lastError: message.slice(0, 1000),
        failures: state.failures + 1,
      } satisfies BackupState);
      await notice([
        {
          code: "backup_failed",
          subject: `backups:${deps.storage.id}`,
          message: message.slice(0, 1000),
        },
      ]);
      deps.log(`The scheduled backup failed: ${message}`);
    } finally {
      rmSync(file, { force: true });
      await releaseLease(deps.database, LEASE, owner);
    }
  }

  async function run(options: { wait?: boolean } = {}): Promise<void> {
    const owner = randomBytes(8).toString("hex");
    const holder = await acquireLease(deps.database, LEASE, owner, LEASE_TTL_MS, now());
    if (holder !== null) throw new ConflictError("A backup is already running");
    const done = work(owner).finally(() => {
      current = null;
    });
    current = done;
    if (options.wait !== false) await done;
  }

  function schedule(delay: number) {
    if (stopped) return;
    timer = setTimeout(() => void tick(), Math.max(0, Math.min(delay, MAX_WAIT_MS)));
    timer.unref();
  }

  async function tick() {
    try {
      const due = nextAt(await readState());
      if (due.getTime() <= now().getTime() && current === null) {
        await run().catch((error: unknown) => {
          if (!(error instanceof ConflictError)) throw error;
        });
      }
      schedule(Math.max(MINUTE, nextAt(await readState()).getTime() - now().getTime()));
    } catch (error) {
      deps.log(
        `The backup timer failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      schedule(RETRY_BASE_MS);
    }
  }

  return {
    start() {
      schedule(deps.startupDelayMs ?? STARTUP_DELAY_MS);
    },
    async stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      await current?.catch(() => {});
    },
    run,
    async view() {
      const state = await readState();
      return {
        everyHours: deps.config.everyHours,
        keep: deps.config.keep,
        includeBucketMedia: deps.config.includeBucketMedia,
        storage: `${deps.storage.id}, bucket ${deps.config.storage.bucket}`,
        running: current !== null,
        state,
        nextAt: nextAt(state).toISOString(),
      };
    },
  };
}
