import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { executorFor, sessionOf } from "./session.ts";
import { openTestDatabase, type TestDatabase, testDialects } from "./testing.ts";
import {
  countOwnedContent,
  countUsers,
  deleteUser,
  deleteUserSessions,
  getUser,
  getUserByEmail,
  insertUser,
  listUsers,
  recordSignIn,
  setCredentialPassword,
  type UserRecord,
  updateUser,
} from "./users.ts";
import { uuidv7 } from "./uuid.ts";

const TIME = "2026-12-04T10:00:00.000Z";

describe.each(testDialects())("users on %s", (dialect) => {
  let test: TestDatabase;
  const session = () => sessionOf(test.database);

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
  });
  afterEach(async () => {
    await test.dispose();
  });

  function user(overrides: Partial<UserRecord> = {}): UserRecord {
    const id = uuidv7();
    return {
      id,
      name: "Ada",
      email: `${id}@example.com`,
      emailVerified: false,
      image: null,
      role: "author",
      mustChangePassword: false,
      lastSignInAt: null,
      createdAt: TIME,
      updatedAt: TIME,
      ...overrides,
    };
  }

  it("records the last sign-in without changing the account", async () => {
    const ada = user();
    await insertUser(session(), ada);
    await recordSignIn(session(), ada.id, "2026-12-21T09:30:00.000Z");
    await expect(getUser(session(), ada.id)).resolves.toEqual({
      ...ada,
      lastSignInAt: "2026-12-21T09:30:00.000Z",
    });
    await recordSignIn(session(), "not-a-user", TIME);
  });

  it("inserts, reads, lists, counts and updates users", async () => {
    const ada = user({ role: "admin" });
    const bob = user({ name: "Bob" });
    await insertUser(session(), ada);
    await insertUser(session(), bob);
    await expect(getUser(session(), ada.id)).resolves.toEqual(ada);
    await expect(getUser(session(), "nope")).resolves.toBeNull();
    await expect(getUserByEmail(session(), bob.email)).resolves.toEqual(bob);
    expect((await listUsers(session())).items.map((u) => u.id).sort()).toEqual(
      [ada.id, bob.id].sort(),
    );
    await expect(countUsers(session())).resolves.toBe(2);
    await expect(countUsers(session(), "admin")).resolves.toBe(1);
    await updateUser(session(), bob.id, { role: "editor", name: "Robert" }, TIME);
    await expect(getUser(session(), bob.id)).resolves.toMatchObject({
      role: "editor",
      name: "Robert",
      mustChangePassword: false,
    });
    await updateUser(session(), bob.id, { mustChangePassword: true }, TIME);
    await expect(getUser(session(), bob.id)).resolves.toMatchObject({ mustChangePassword: true });
    await updateUser(session(), bob.id, { mustChangePassword: false }, TIME);
    await expect(getUser(session(), bob.id)).resolves.toMatchObject({ mustChangePassword: false });
  });

  it("hands content over on delete and revokes sessions", async () => {
    const ada = user();
    const bob = user();
    await insertUser(session(), ada);
    await insertUser(session(), bob);
    const ex = executorFor(session());
    await ex.run(
      "INSERT INTO cms_collections (slug, definition, hash, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      ["posts", "{}", "h", "code", timeValue(TIME), timeValue(TIME)],
    );
    await ex.run(
      "INSERT INTO cms_entries (id, collection, slug, status, author, locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [uuidv7(), "posts", "a", "draft", ada.id, "en", timeValue(TIME), timeValue(TIME)],
    );
    await expect(countOwnedContent(session(), ada.id)).resolves.toEqual({ entries: 1, media: 0 });

    await setCredentialPassword(session(), ada.id, "hash-1", uuidv7(), TIME);
    await setCredentialPassword(session(), ada.id, "hash-2", uuidv7(), TIME);
    const accounts = await ex.all<{ password: string }>(
      "SELECT password FROM cms_accounts WHERE user_id = ?",
      [ada.id],
    );
    expect(accounts).toEqual([{ password: "hash-2" }]);

    const token = uuidv7();
    await ex.run(
      "INSERT INTO cms_sessions (id, user_id, token, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      [uuidv7(), ada.id, token, ...[TIME, TIME, TIME].map((t) => timeValue(t))],
    );
    await expect(deleteUserSessions(session(), ada.id)).resolves.toBe(1);

    await deleteUser(session(), ada.id, bob.id);
    await expect(getUser(session(), ada.id)).resolves.toBeNull();
    await expect(countOwnedContent(session(), bob.id)).resolves.toEqual({ entries: 1, media: 0 });
  });

  function timeValue(iso: string): unknown {
    return dialect === "sqlite" ? Date.parse(iso) : iso;
  }
});
