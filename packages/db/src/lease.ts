import type { Database } from "./database.ts";
import { readSetting, writeSetting } from "./entries/queries.ts";
import { executorFor, type Session, transaction } from "./session.ts";

/** A lease is a row of `cms_settings` under this prefix; internal, never exported. */
const LEASE_PREFIX = "internal.lease.";

interface LeaseValue {
  owner: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
}

function leaseOf(value: unknown): LeaseValue | null {
  if (typeof value !== "object" || value === null) return null;
  const { owner, expiresAt } = value as Partial<LeaseValue>;
  return typeof owner === "string" && typeof expiresAt === "number" ? { owner, expiresAt } : null;
}

/** Serializes lease changes: `BEGIN IMMEDIATE` on SQLite, an advisory lock on Postgres. */
async function exclusive<T>(database: Database, work: (session: Session) => Promise<T>) {
  return transaction(database, async (session) => {
    const ex = executorFor(session);
    if (ex.dialect === "postgres") {
      await ex.all("SELECT pg_advisory_xact_lock(hashtext(?))", ["cms_leases"]);
    }
    return work(session);
  });
}

export interface LeaseHolder {
  owner: string;
  expiresAt: Date;
}

/**
 * Takes the named lease for `ttlMs`, across processes sharing the database.
 * Returns `null` when taken, or the current holder when someone else has it.
 * The same owner can take it again, which renews it. An expired lease is
 * free, so a crashed process does not hold it forever.
 */
export async function acquireLease(
  database: Database,
  name: string,
  owner: string,
  ttlMs: number,
  now: Date = new Date(),
): Promise<LeaseHolder | null> {
  return exclusive(database, async (session) => {
    const key = `${LEASE_PREFIX}${name}`;
    const current = leaseOf(await readSetting(session, key));
    if (current !== null && current.owner !== owner && current.expiresAt > now.getTime()) {
      return { owner: current.owner, expiresAt: new Date(current.expiresAt) };
    }
    await writeSetting(session, key, { owner, expiresAt: now.getTime() + ttlMs });
    return null;
  });
}

/** Releases the lease if `owner` still holds it. */
export async function releaseLease(database: Database, name: string, owner: string): Promise<void> {
  await exclusive(database, async (session) => {
    const key = `${LEASE_PREFIX}${name}`;
    const current = leaseOf(await readSetting(session, key));
    if (current?.owner === owner) {
      await executorFor(session).run("DELETE FROM cms_settings WHERE key = ?", [key]);
    }
  });
}
