import type { Role } from "@coreleaf/schema";
import { fromDatabaseValue, toDatabaseValue } from "./collections/values.ts";
import { isUuid } from "./entries/queries.ts";
import { type Executor, executorFor, type Session } from "./session.ts";

/**
 * Users of the CMS. Better Auth owns sign-in and sessions through its adapter;
 * these functions serve the users service of `@coreleaf/core` (ADR 0009).
 */

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  role: Role;
  /** An admin set the password: the user changes it at the next sign-in. */
  mustChangePassword: boolean;
  /** The last successful sign-in; `null` until the first (ADR 0052). */
  lastSignInAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type UserChanges = Partial<
  Pick<UserRecord, "name" | "email" | "role" | "image" | "mustChangePassword">
>;

interface UserRow {
  id: unknown;
  name: string;
  email: string;
  email_verified: unknown;
  image: string | null;
  role: string;
  must_change_password: unknown;
  last_sign_in_at: unknown;
  created_at: unknown;
  updated_at: unknown;
}

/** The provider id Better Auth gives email and password accounts. */
export const CREDENTIAL_PROVIDER = "credential";

const time = (ex: Executor, iso: string) => toDatabaseValue(ex.dialect, { kind: "timestamp" }, iso);
const readTime = (ex: Executor, value: unknown) =>
  fromDatabaseValue(ex.dialect, { kind: "timestamp" }, value) as string;

const USER_COLUMNS: Record<keyof UserChanges, string> = {
  name: "name",
  email: "email",
  role: "role",
  image: "image",
  mustChangePassword: "must_change_password",
};

function toUser(ex: Executor, row: UserRow): UserRecord {
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    emailVerified: fromDatabaseValue(ex.dialect, { kind: "boolean" }, row.email_verified) === true,
    image: row.image,
    role: row.role as Role,
    mustChangePassword:
      fromDatabaseValue(ex.dialect, { kind: "boolean" }, row.must_change_password) === true,
    lastSignInAt: row.last_sign_in_at === null ? null : readTime(ex, row.last_sign_in_at),
    createdAt: readTime(ex, row.created_at),
    updatedAt: readTime(ex, row.updated_at),
  };
}

/** A new user: never signed in, unless said otherwise. */
export type NewUserRecord = Omit<UserRecord, "lastSignInAt"> & { lastSignInAt?: string | null };

export async function insertUser(session: Session, user: NewUserRecord): Promise<void> {
  const ex = executorFor(session);
  const signedIn = user.lastSignInAt ?? null;
  await ex.run(
    "INSERT INTO cms_users (id, name, email, email_verified, image, role, must_change_password, last_sign_in_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      user.id,
      user.name,
      user.email,
      toDatabaseValue(ex.dialect, { kind: "boolean" }, user.emailVerified),
      user.image,
      user.role,
      toDatabaseValue(ex.dialect, { kind: "boolean" }, user.mustChangePassword),
      signedIn === null ? null : time(ex, signedIn),
      time(ex, user.createdAt),
      time(ex, user.updatedAt),
    ],
  );
}

/**
 * Records a successful sign-in (ADR 0052). Not `updated_at`: signing in does
 * not change the account.
 */
export async function recordSignIn(session: Session, id: string, at: string): Promise<void> {
  if (!isUuid(id)) return;
  const ex = executorFor(session);
  await ex.run("UPDATE cms_users SET last_sign_in_at = ? WHERE id = ?", [time(ex, at), id]);
}

export async function getUser(session: Session, id: string): Promise<UserRecord | null> {
  if (!isUuid(id)) return null;
  const ex = executorFor(session);
  const [row] = await ex.all<UserRow>("SELECT * FROM cms_users WHERE id = ?", [id]);
  return row === undefined ? null : toUser(ex, row);
}

export async function getUserByEmail(session: Session, email: string): Promise<UserRecord | null> {
  const ex = executorFor(session);
  const [row] = await ex.all<UserRow>("SELECT * FROM cms_users WHERE email = ?", [email]);
  return row === undefined ? null : toUser(ex, row);
}

export async function listUsers(
  session: Session,
  query: {
    role?: Role | undefined;
    /** Roles left out, such as `member` from the authors. */
    exceptRoles?: readonly Role[] | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
  } = {},
): Promise<{ items: UserRecord[]; total: number }> {
  const ex = executorFor(session);
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (query.role !== undefined) {
    conditions.push("role = ?");
    params.push(query.role);
  }
  if (query.exceptRoles !== undefined && query.exceptRoles.length > 0) {
    conditions.push(`role NOT IN (${query.exceptRoles.map(() => "?").join(", ")})`);
    params.push(...query.exceptRoles);
  }
  const where = conditions.length === 0 ? "" : ` WHERE ${conditions.join(" AND ")}`;
  const limit = Math.max(0, Math.min(query.limit ?? 50, 500));
  const offset = Math.max(0, query.offset ?? 0);
  const rows = await ex.all<UserRow>(
    `SELECT * FROM cms_users${where} ORDER BY created_at, id LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const [count] = await ex.all<{ n: unknown }>(
    `SELECT count(*) AS n FROM cms_users${where}`,
    params,
  );
  return { items: rows.map((r) => toUser(ex, r)), total: Number(count?.n ?? 0) };
}

export async function countUsers(session: Session, role?: Role): Promise<number> {
  return (await listUsers(session, { role, limit: 0 })).total;
}

export async function updateUser(
  session: Session,
  id: string,
  changes: UserChanges,
  updatedAt: string,
): Promise<void> {
  const ex = executorFor(session);
  const keys = Object.keys(changes) as (keyof UserChanges)[];
  const sets = [...keys.map((key) => `${USER_COLUMNS[key]} = ?`), "updated_at = ?"];
  await ex.run(`UPDATE cms_users SET ${sets.join(", ")} WHERE id = ?`, [
    ...keys.map((key) =>
      key === "mustChangePassword"
        ? toDatabaseValue(ex.dialect, { kind: "boolean" }, changes[key] === true)
        : (changes[key] ?? null),
    ),
    time(ex, updatedAt),
    id,
  ]);
}

/** Entries and media the user authored, which a deletion must hand over. */
export async function countOwnedContent(
  session: Session,
  id: string,
): Promise<{ entries: number; media: number }> {
  const ex = executorFor(session);
  const [entries] = await ex.all<{ n: unknown }>(
    "SELECT count(*) AS n FROM cms_entries WHERE author = ?",
    [id],
  );
  const [media] = await ex.all<{ n: unknown }>(
    "SELECT count(*) AS n FROM cms_media WHERE created_by = ?",
    [id],
  );
  return { entries: Number(entries?.n ?? 0), media: Number(media?.n ?? 0) };
}

/**
 * Deletes a user. Entries, revisions and media they authored pass to
 * `reassignTo`; sessions and accounts go with the user.
 */
export async function deleteUser(
  session: Session,
  id: string,
  reassignTo: string | null,
): Promise<void> {
  const ex = executorFor(session);
  if (reassignTo !== null) {
    await ex.run("UPDATE cms_entries SET author = ? WHERE author = ?", [reassignTo, id]);
    await ex.run("UPDATE cms_revisions SET author = ? WHERE author = ?", [reassignTo, id]);
    await ex.run("UPDATE cms_media SET created_by = ? WHERE created_by = ?", [reassignTo, id]);
  }
  await ex.run("DELETE FROM cms_sessions WHERE user_id = ?", [id]);
  await ex.run("DELETE FROM cms_accounts WHERE user_id = ?", [id]);
  await ex.run("DELETE FROM cms_users WHERE id = ?", [id]);
}

/** Signs the user out everywhere; returns how many sessions were revoked. */
export async function deleteUserSessions(session: Session, userId: string): Promise<number> {
  return executorFor(session).run("DELETE FROM cms_sessions WHERE user_id = ?", [userId]);
}

/** Sets the hash of the user's email and password account, creating it if missing. */
export async function setCredentialPassword(
  session: Session,
  userId: string,
  hash: string,
  accountId: string,
  at: string,
): Promise<void> {
  const ex = executorFor(session);
  const changed = await ex.run(
    "UPDATE cms_accounts SET password = ?, updated_at = ? WHERE user_id = ? AND provider_id = ?",
    [hash, time(ex, at), userId, CREDENTIAL_PROVIDER],
  );
  if (changed > 0) return;
  await ex.run(
    "INSERT INTO cms_accounts (id, user_id, account_id, provider_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [accountId, userId, userId, CREDENTIAL_PROVIDER, hash, time(ex, at), time(ex, at)],
  );
}
