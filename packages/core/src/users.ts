import {
  countOwnedContent,
  countUsers,
  type Database,
  deleteUser,
  deleteUserSessions,
  getUser,
  getUserByEmail,
  insertUser,
  listUsers,
  sessionOf,
  setCredentialPassword,
  transaction,
  type UserChanges,
  type UserRecord,
  updateUser,
  uuidv7,
} from "@coreleaf/db";
import {
  type CreateUserInput,
  CreateUserInputSchema,
  PasswordSchema,
  type Role,
  type UpdateOwnAccountInput,
  UpdateOwnAccountInputSchema,
  type UpdateUserInput,
  UpdateUserInputSchema,
} from "@coreleaf/schema";
import type { z } from "zod";
import {
  type AccessOptions,
  type Actor,
  type CapabilityRegistry,
  createCapabilityRegistry,
  ForbiddenError,
} from "./access.ts";
import type { ChangeEvents } from "./changes.ts";
import { ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import { parse } from "./values.ts";

/** A user as the users service returns it; never includes the password. */
export type User = UserRecord;

/** What anyone may see of a user, e.g. as the author of a published entry (ADR 0009). */
export interface PublicProfile {
  id: string;
  name: string;
}

/** Hashes passwords the way the authentication layer verifies them (Better Auth, ADR 0014). */
export interface PasswordHasher {
  hash(password: string): Promise<string>;
}

export interface UsersServiceOptions {
  database: Database;
  passwords: PasswordHasher;
  /** Roles and capabilities (ADR 0009). Default: the built-in roles. */
  capabilities?: CapabilityRegistry | undefined;
  /**
   * Told after a committed change of a user's public profile (the name pages
   * show) or a deletion (ADR 0028). A password, role or email: nothing.
   */
  changes?: ChangeEvents | undefined;
  /** Clock, for tests. */
  now?: (() => Date) | undefined;
}

export type BootstrapResult = { status: "created"; user: User } | { status: "skipped" };

/**
 * Users of the CMS (ADR 0014). Everything but `publicProfile` needs
 * `users:manage`, except reading one's own account.
 */
export interface UsersService {
  list(
    query: { role?: Role | undefined; limit?: number | undefined; offset?: number | undefined },
    options: AccessOptions,
  ): Promise<{ items: User[]; total: number }>;
  get(id: string, options: AccessOptions): Promise<User>;
  publicProfile(id: string): Promise<PublicProfile>;
  /**
   * The public profiles of every user, to filter entries by author. Needs
   * `content:read_private`, which already shows others' entries; never the
   * email or the role.
   */
  authors(
    query: { limit?: number | undefined; offset?: number | undefined },
    options: AccessOptions,
  ): Promise<{ items: PublicProfile[]; total: number }>;
  /** A user created by another user must change the password at the first sign-in. */
  create(input: CreateUserInput, options: AccessOptions): Promise<User>;
  /** Changing the role revokes the user's sessions. The last admin keeps the role. */
  update(id: string, input: UpdateUserInput, options: AccessOptions): Promise<User>;
  /**
   * Sets a new password and revokes the user's sessions. Another user's
   * password must be changed at their next sign-in (D5 of phase 2 task 10).
   */
  setPassword(id: string, password: string, options: AccessOptions): Promise<void>;
  /** Changes the signed-in user's own name; every role may (D6). */
  updateOwnAccount(input: UpdateOwnAccountInput, options: AccessOptions): Promise<User>;
  /**
   * Records that the signed-in user changed their own password, which Better
   * Auth verified and stored: the password no longer needs changing.
   */
  ownPasswordChanged(options: AccessOptions): Promise<void>;
  /**
   * Deletes a user and revokes their sessions. A user with content needs
   * `reassignTo`, the user who inherits it: an author, an editor or an admin.
   * The last admin cannot be deleted, nor can one's own account. `dryRun`
   * checks the same and answers what the user owns, changing nothing
   * (phase 2 task 10, D1).
   */
  delete(
    id: string,
    options: AccessOptions & { reassignTo?: string | undefined; dryRun?: boolean | undefined },
  ): Promise<UserDeletion>;
  /**
   * Creates the first admin when there are no users yet; otherwise does
   * nothing. For boot only (ADR 0014).
   */
  bootstrapAdmin(input: {
    email: string;
    password: string;
    name?: string | undefined;
  }): Promise<BootstrapResult>;
}

export interface OwnedContent {
  entries: number;
  media: number;
}

export interface UserDeletion {
  /** `planned`: the dry run; nothing changed. */
  status: "deleted" | "planned";
  /** What the user owns. */
  owned: OwnedContent;
  /** What went to `reassignTo`: nothing in a dry run. */
  reassigned: OwnedContent;
}

/** The roles that can own content, and so inherit it (D1 of phase 2 task 10). */
export const CONTENT_OWNER_ROLES: readonly Role[] = ["admin", "editor", "author"];

const ownAccount = (actor: Actor, id: string) => actor.type === "user" && actor.id === id;

export function createUsersService(options: UsersServiceOptions): UsersService {
  const { database, passwords } = options;
  const capabilities = options.capabilities ?? createCapabilityRegistry();
  const now = options.now ?? (() => new Date());
  const requireManage = (actor: Actor, action: string) =>
    capabilities.require(actor, "users:manage", action);

  async function load(id: string): Promise<User> {
    const user = await getUser(sessionOf(database), id);
    if (user === null) throw new NotFoundError(`User not found: "${id}"`);
    return user;
  }

  /** `mustChangePassword`: someone else chose the password (D5 of phase 2 task 10). */
  async function create(
    input: z.output<typeof CreateUserInputSchema>,
    mustChangePassword: boolean,
  ): Promise<User> {
    const hash = await passwords.hash(input.password);
    return transaction(database, async (session) => {
      if ((await getUserByEmail(session, input.email)) !== null) {
        throw new ConflictError(`Email already in use: "${input.email}"`);
      }
      const time = now().toISOString();
      const user: User = {
        id: uuidv7(),
        name: input.name,
        email: input.email,
        emailVerified: false,
        image: null,
        role: input.role,
        mustChangePassword,
        lastSignInAt: null,
        createdAt: time,
        updatedAt: time,
      };
      await insertUser(session, user);
      await setCredentialPassword(session, user.id, hash, uuidv7(), time);
      return user;
    });
  }

  return {
    async list(query, { actor }) {
      requireManage(actor, "list users");
      return listUsers(sessionOf(database), query);
    },

    async get(id, { actor }) {
      if (!(actor.type === "user" && actor.id === id)) requireManage(actor, "see other users");
      return load(id);
    },

    async authors(query, { actor }) {
      capabilities.require(actor, "content:read_private", "list authors");
      // A member can sign in but writes nothing: never an author.
      const { items, total } = await listUsers(sessionOf(database), {
        ...query,
        exceptRoles: ["member"],
      });
      return { items: items.map(({ id, name }) => ({ id, name })), total };
    },

    async publicProfile(id) {
      const { name } = await load(id);
      return { id, name };
    },

    async create(rawInput, { actor }) {
      requireManage(actor, "create users");
      // A password an admin chose is changed at the first sign-in; the system
      // (the CLI, tests) creates accounts whose owner set the password.
      return create(parse(CreateUserInputSchema, rawInput), actor.type === "user");
    },

    async update(id, rawInput, { actor }) {
      requireManage(actor, "change users");
      const input = parse(UpdateUserInputSchema, rawInput);
      let renamed = false;
      const result = await transaction(database, async (session) => {
        const current = await getUser(session, id);
        if (current === null) throw new NotFoundError(`User not found: "${id}"`);
        const changes: UserChanges = {};
        if (input.name !== undefined) changes.name = input.name;
        renamed = input.name !== undefined && input.name !== current.name;
        if (input.email !== undefined && input.email !== current.email) {
          if ((await getUserByEmail(session, input.email)) !== null) {
            throw new ConflictError(`Email already in use: "${input.email}"`);
          }
          changes.email = input.email;
        }
        const role = input.role;
        const roleChanges = role !== undefined && role !== current.role;
        if (roleChanges && current.role === "admin" && ownAccount(actor, id)) {
          throw ValidationError.at(["role"], "You cannot remove your own admin role");
        }
        if (roleChanges) {
          if (current.role === "admin" && (await countUsers(session, "admin")) <= 1) {
            throw new ConflictError("The last admin cannot lose the admin role");
          }
          changes.role = role;
        }
        await updateUser(session, id, changes, now().toISOString());
        // The session carries the role: a changed role signs the user out.
        if (roleChanges) await deleteUserSessions(session, id);
        const updated = await getUser(session, id);
        return updated ?? current;
      });
      if (renamed) options.changes?.emit("user:changed", { id });
      return result;
    },

    async setPassword(id, password, { actor }) {
      requireManage(actor, "reset passwords");
      const valid = parse(PasswordSchema, password);
      await load(id);
      const hash = await passwords.hash(valid);
      await transaction(database, async (session) => {
        const time = now().toISOString();
        await setCredentialPassword(session, id, hash, uuidv7(), time);
        await updateUser(session, id, { mustChangePassword: !ownAccount(actor, id) }, time);
        await deleteUserSessions(session, id);
      });
    },

    async updateOwnAccount(rawInput, { actor }) {
      if (actor.type !== "user") throw new ForbiddenError("Only a signed-in user has an account");
      const input = parse(UpdateOwnAccountInputSchema, rawInput);
      const current = await load(actor.id);
      await updateUser(sessionOf(database), actor.id, { name: input.name }, now().toISOString());
      if (input.name !== current.name) options.changes?.emit("user:changed", { id: actor.id });
      return load(actor.id);
    },

    async ownPasswordChanged({ actor }) {
      if (actor.type !== "user") throw new ForbiddenError("Only a signed-in user has a password");
      await updateUser(
        sessionOf(database),
        actor.id,
        { mustChangePassword: false },
        now().toISOString(),
      );
    },

    async delete(id, { actor, reassignTo, dryRun = false }) {
      requireManage(actor, "delete users");
      const deletion = await transaction(database, async (session): Promise<UserDeletion> => {
        const user = await getUser(session, id);
        if (user === null) throw new NotFoundError(`User not found: "${id}"`);
        if (ownAccount(actor, id)) throw new ConflictError("You cannot delete your own account");
        if (user.role === "admin" && (await countUsers(session, "admin")) <= 1) {
          throw new ConflictError("The last admin cannot be deleted");
        }
        const owned = await countOwnedContent(session, id);
        const hasContent = owned.entries > 0 || owned.media > 0;
        if (reassignTo !== undefined) {
          if (reassignTo === id) {
            throw ValidationError.at(["reassignTo"], "Choose another user to inherit the content");
          }
          const heir = await getUser(session, reassignTo);
          if (heir === null) {
            throw ValidationError.at(["reassignTo"], `User not found: "${reassignTo}"`);
          }
          if (!CONTENT_OWNER_ROLES.includes(heir.role)) {
            throw ValidationError.at(
              ["reassignTo"],
              "The content can only go to an author, an editor or an admin",
            );
          }
        } else if (hasContent && !dryRun) {
          throw new ConflictError(
            `The user has ${owned.entries} entries and ${owned.media} media items; pass reassignTo with the user who inherits them`,
          );
        }
        const none = { entries: 0, media: 0 };
        if (dryRun) return { status: "planned", owned, reassigned: none };
        await deleteUser(session, id, reassignTo ?? null);
        return { status: "deleted", owned, reassigned: reassignTo === undefined ? none : owned };
      });
      // Its entries now show the heir, or no author.
      if (deletion.status === "deleted") options.changes?.emit("user:changed", { id });
      return deletion;
    },

    async bootstrapAdmin({ email, password, name }) {
      if ((await countUsers(sessionOf(database))) > 0) return { status: "skipped" };
      const user = await create(
        parse(CreateUserInputSchema, { name: name ?? "Admin", email, role: "admin", password }),
        false,
      );
      return { status: "created", user };
    },
  };
}
