import { uuidv7 } from "@coreleaf/db";
import {
  countTestSessions,
  credentialHashOf,
  insertTestSession,
  openTestDatabase,
  type TestDatabase,
  testDialects,
} from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Actor, ForbiddenError, SYSTEM_ACTOR, userActor } from "./access.ts";
import { createEntriesService } from "./entries.ts";
import { ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import { createSchemaRegistry } from "./registry.ts";
import { createUsersService, type UsersService } from "./users.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [{ name: "title", label: "Title", type: "text" }],
};

const passwords = { hash: async (password: string) => `hashed:${password}` };

describe.each(testDialects())("users on %s", (dialect) => {
  let test: TestDatabase;
  let users: UsersService;
  const system = { actor: SYSTEM_ACTOR };

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    users = createUsersService({ database: test.database, passwords });
  });
  afterEach(async () => {
    await test.dispose();
  });

  const sessionsOf = (userId: string) => ({
    add: () => insertTestSession(test.database, userId),
    count: () => countTestSessions(test.database, userId),
    passwordHash: () => credentialHashOf(test.database, userId),
  });

  it("bootstraps the first admin only once", async () => {
    await expect(
      users.bootstrapAdmin({ email: "root@example.com", password: "short" }),
    ).rejects.toBeInstanceOf(ValidationError);
    const first = await users.bootstrapAdmin({
      email: "Root@Example.com",
      password: "long enough",
    });
    expect(first.status).toBe("created");
    expect(first.status === "created" && first.user).toMatchObject({
      email: "root@example.com",
      role: "admin",
      name: "Admin",
    });
    await expect(
      users.bootstrapAdmin({ email: "other@example.com", password: "long enough" }),
    ).resolves.toEqual({ status: "skipped" });
  });

  it("creates, reads, lists and updates users with users:manage", async () => {
    const ada = await users.create(
      { name: "Ada", email: "ada@example.com", role: "editor", password: "long enough" },
      system,
    );
    await expect(
      users.create(
        { name: "Ada 2", email: "ADA@example.com", role: "author", password: "long enough" },
        system,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    const editor = userActor(ada.id, "editor");
    await expect(users.get(ada.id, { actor: editor })).resolves.toMatchObject({ name: "Ada" });
    await expect(users.list({}, { actor: editor })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      users.create(
        { name: "X", email: "x@example.com", role: "admin", password: "long enough" },
        { actor: editor },
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await users.list({}, system)).total).toBe(1);
    await expect(users.publicProfile(ada.id)).resolves.toEqual({ id: ada.id, name: "Ada" });
    const renamed = await users.update(ada.id, { name: "Ada L." }, system);
    expect(renamed.name).toBe("Ada L.");
    await expect(users.get(uuidv7(), system)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("revokes sessions when the role or the password changes", async () => {
    const ada = await users.create(
      { name: "Ada", email: "ada@example.com", role: "author", password: "long enough" },
      system,
    );
    const sessions = sessionsOf(ada.id);
    await sessions.add();
    await users.update(ada.id, { name: "Same role" }, system);
    expect(await sessions.count()).toBe(1);
    await users.update(ada.id, { role: "editor" }, system);
    expect(await sessions.count()).toBe(0);
    await sessions.add();
    await users.setPassword(ada.id, "a new long password", system);
    expect(await sessions.count()).toBe(0);
    expect(await sessions.passwordHash()).toBe("hashed:a new long password");
    await expect(users.setPassword(ada.id, "short", system)).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("protects the last admin", async () => {
    const first = await users.bootstrapAdmin({
      email: "root@example.com",
      password: "long enough",
    });
    if (first.status !== "created") throw new Error("expected an admin");
    const root = first.user;
    await expect(users.update(root.id, { role: "editor" }, system)).rejects.toThrow(/last admin/);
    await expect(users.delete(root.id, system)).rejects.toThrow(/last admin/);
    const second = await users.create(
      { name: "B", email: "b@example.com", role: "admin", password: "long enough" },
      system,
    );
    await users.update(root.id, { role: "editor" }, system);
    await expect(users.delete(second.id, system)).rejects.toThrow(/last admin/);
  });

  it("deletes users with content only with reassignTo", async () => {
    const registry = await createSchemaRegistry({ database: test.database, collections: [posts] });
    const entries = createEntriesService({ database: test.database, registry });
    const author = await users.create(
      { name: "A", email: "a@example.com", role: "author", password: "long enough" },
      system,
    );
    const heir = await users.create(
      { name: "H", email: "h@example.com", role: "editor", password: "long enough" },
      system,
    );
    const actor: Actor = userActor(author.id, "author");
    const entry = await entries.create("posts", { values: { title: "Mine" } }, { actor });
    await expect(users.delete(author.id, system)).rejects.toThrow(/1 entries and 0 media/);
    await expect(
      users.delete(author.id, { ...system, reassignTo: author.id }),
    ).rejects.toBeInstanceOf(ValidationError);
    // The dry run says what the user owns and changes nothing.
    await expect(users.delete(author.id, { ...system, dryRun: true })).resolves.toEqual({
      status: "planned",
      owned: { entries: 1, media: 0 },
      reassigned: { entries: 0, media: 0 },
    });
    // Content goes only to a user who can own it.
    const contributor = await users.create(
      { name: "C", email: "c@example.com", role: "contributor", password: "long enough" },
      system,
    );
    await expect(
      users.delete(author.id, { ...system, reassignTo: contributor.id, dryRun: true }),
    ).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["reassignTo"] })] });
    await expect(users.delete(author.id, { ...system, reassignTo: heir.id })).resolves.toEqual({
      status: "deleted",
      owned: { entries: 1, media: 0 },
      reassigned: { entries: 1, media: 0 },
    });
    expect((await entries.get("posts", entry.id, system)).author).toBe(heir.id);
    await expect(
      users.delete(heir.id, { actor: userActor(heir.id, "editor") }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const empty = await users.create(
      { name: "E", email: "e@example.com", role: "contributor", password: "long enough" },
      system,
    );
    await expect(users.delete(empty.id, system)).resolves.toEqual({
      status: "deleted",
      owned: { entries: 0, media: 0 },
      reassigned: { entries: 0, media: 0 },
    });
  });

  it("makes a user change a password an admin set, and lets anyone change their own account", async () => {
    const ada = await users.create(
      { name: "Ada", email: "ada@example.com", role: "contributor", password: "long enough" },
      system,
    );
    expect(ada.mustChangePassword).toBe(false);
    const self = { actor: userActor(ada.id, "contributor") };
    await users.setPassword(ada.id, "set by an admin", system);
    expect((await users.get(ada.id, self)).mustChangePassword).toBe(true);
    await users.ownPasswordChanged(self);
    expect((await users.get(ada.id, self)).mustChangePassword).toBe(false);

    await expect(users.updateOwnAccount({ name: "  Ada L.  " }, self)).resolves.toMatchObject({
      name: "Ada L.",
      role: "contributor",
    });
    await expect(users.updateOwnAccount({ name: "" }, self)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(users.ownPasswordChanged(system)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("makes a user an admin created change the password at the first sign-in", async () => {
    const first = await users.bootstrapAdmin({
      email: "root@example.com",
      password: "long enough",
    });
    if (first.status !== "created") throw new Error("expected an admin");
    expect(first.user.mustChangePassword).toBe(false);
    const admin = { actor: userActor(first.user.id, "admin") };
    const created = await users.create(
      { name: "Bo", email: "bo@example.com", role: "author", password: "chosen by root" },
      admin,
    );
    expect(created.mustChangePassword).toBe(true);
    const bySystem = await users.create(
      { name: "Cy", email: "cy@example.com", role: "author", password: "chosen by cy" },
      system,
    );
    expect(bySystem.mustChangePassword).toBe(false);
  });

  it("does not ask admins to change their own password again", async () => {
    const first = await users.bootstrapAdmin({
      email: "root@example.com",
      password: "long enough",
    });
    if (first.status !== "created") throw new Error("expected an admin");
    const self = { actor: userActor(first.user.id, "admin") };
    await users.setPassword(first.user.id, "my own new one", self);
    expect((await users.get(first.user.id, self)).mustChangePassword).toBe(false);
  });

  it("refuses deleting one's own account and removing one's own admin role", async () => {
    const first = await users.bootstrapAdmin({
      email: "root@example.com",
      password: "long enough",
    });
    if (first.status !== "created") throw new Error("expected an admin");
    const second = await users.create(
      { name: "B", email: "b@example.com", role: "admin", password: "long enough" },
      system,
    );
    const self = { actor: userActor(second.id, "admin") };
    await expect(users.update(second.id, { role: "editor" }, self)).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: ["role"] })],
    });
    await expect(users.delete(second.id, self)).rejects.toThrow(/your own account/);
    await expect(users.delete(second.id, { ...self, dryRun: true })).rejects.toBeInstanceOf(
      ConflictError,
    );
    // Another admin can do both.
    const other = { actor: userActor(first.user.id, "admin") };
    await expect(users.update(second.id, { role: "editor" }, other)).resolves.toMatchObject({
      role: "editor",
    });
    await expect(users.delete(second.id, other)).resolves.toMatchObject({ status: "deleted" });
  });
});
