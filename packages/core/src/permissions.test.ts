import { insertUser, sessionOf, uuidv7 } from "@coreleaf/db";
import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput, Role, SingletonInput, TaxonomyInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Actor,
  ANONYMOUS_ACTOR,
  ForbiddenError,
  SYSTEM_ACTOR,
  UnauthenticatedError,
  userActor,
} from "./access.ts";
import { createEntriesService, type EntriesService, type Entry } from "./entries.ts";
import { NotFoundError } from "./errors.ts";
import { createHooks } from "./hooks.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";
import { createSingletonsService, type SingletonsService } from "./singletons.ts";
import { createTermsService, type TermsService } from "./terms.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [{ name: "title", label: "Title", type: "text", required: true }],
  supports: { taxonomies: ["tags"] },
};
const tags: TaxonomyInput = { slug: "tags", labels: { singular: "Tag", plural: "Tags" } };
const site: SingletonInput = {
  slug: "site",
  label: "Site",
  fields: [{ name: "name", label: "Name", type: "text" }],
};

const ROLES_UNDER_TEST: Role[] = ["admin", "editor", "author", "contributor"];
type Outcome = "ok" | "forbidden" | "not_found" | "unauthenticated";

async function outcome(work: () => Promise<unknown>): Promise<Outcome> {
  try {
    await work();
    return "ok";
  } catch (error) {
    if (error instanceof ForbiddenError) return "forbidden";
    if (error instanceof NotFoundError) return "not_found";
    if (error instanceof UnauthenticatedError) return "unauthenticated";
    throw error;
  }
}

describe.each(testDialects())("permissions on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let entries: EntriesService;
  let terms: TermsService;
  let singletons: SingletonsService;
  const actors = {} as Record<Role | "other", Actor>;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({
      database: test.database,
      collections: [posts],
      taxonomies: [tags],
      singletons: [site],
    });
    for (const role of [...ROLES_UNDER_TEST, "other"] as const) {
      const id = uuidv7();
      const time = new Date().toISOString();
      await insertUser(sessionOf(test.database), {
        id,
        name: role,
        email: `${role}@example.com`,
        emailVerified: false,
        image: null,
        mustChangePassword: false,
        role: role === "other" ? "author" : role,
        createdAt: time,
        updatedAt: time,
      });
      actors[role] = userActor(id, role === "other" ? "author" : role);
    }
    const options = { database: test.database, registry };
    entries = createEntriesService(options);
    terms = createTermsService(options);
    singletons = createSingletonsService(options);
  });
  afterEach(async () => {
    await test.dispose();
  });

  const as = (actor: Actor) => ({ actor });
  const create = (actor: Actor, status: Entry["status"] = "draft") =>
    entries.create("posts", { status, values: { title: "T" } }, as(actor));
  /** An entry of another author, created by the system with that author. */
  async function othersEntry(status: Entry["status"]): Promise<Entry> {
    const entry = await create(actors.other, "draft");
    return status === "draft"
      ? entry
      : entries.update("posts", entry.id, { status }, as(SYSTEM_ACTOR));
  }
  async function matrix(work: (actor: Actor) => Promise<unknown>) {
    const result: Partial<Record<Role | "anonymous", Outcome>> = {};
    for (const role of ROLES_UNDER_TEST) result[role] = await outcome(() => work(actors[role]));
    result.anonymous = await outcome(() => work(ANONYMOUS_ACTOR));
    return result;
  }

  it("creates entries by role and status", async () => {
    expect(await matrix((a) => create(a, "draft"))).toEqual({
      admin: "ok",
      editor: "ok",
      author: "ok",
      contributor: "ok",
      anonymous: "unauthenticated",
    });
    expect(await matrix((a) => create(a, "review"))).toMatchObject({ contributor: "ok" });
    expect(await matrix((a) => create(a, "published"))).toEqual({
      admin: "ok",
      editor: "ok",
      author: "ok",
      contributor: "forbidden",
      anonymous: "unauthenticated",
    });
    const mine = await create(actors.author);
    expect(mine.author).toBe((actors.author as { id: string }).id);
  });

  it("reads what each role may see", async () => {
    const draft = await othersEntry("draft");
    const published = await othersEntry("published");
    const trashed = await othersEntry("published");
    await entries.trash("posts", trashed.id, as(SYSTEM_ACTOR));
    expect(await matrix((a) => entries.get("posts", draft.id, as(a)))).toEqual({
      admin: "ok",
      editor: "ok",
      author: "not_found",
      contributor: "not_found",
      anonymous: "not_found",
    });
    expect(await matrix((a) => entries.get("posts", published.id, as(a)))).toEqual({
      admin: "ok",
      editor: "ok",
      author: "ok",
      contributor: "ok",
      anonymous: "ok",
    });
    expect(await matrix((a) => entries.get("posts", trashed.id, as(a)))).toMatchObject({
      editor: "ok",
      author: "not_found",
      anonymous: "not_found",
    });
    const own = await create(actors.contributor);
    const count = async (actor: Actor) =>
      (await entries.list("posts", { trashed: "include" }, as(actor))).total;
    expect(await count(actors.editor)).toBe(4);
    expect(await count(actors.contributor)).toBe(2); // the published entry and its own draft
    expect(await count(ANONYMOUS_ACTOR)).toBe(1);
    expect(own.status).toBe("draft");
  });

  it("edits own and others' entries by role", async () => {
    const editOwn = async (actor: Actor) => {
      const entry = await create(actor);
      return entries.update("posts", entry.id, { values: { title: "New" } }, as(actor));
    };
    expect(await matrix(editOwn)).toMatchObject({
      admin: "ok",
      editor: "ok",
      author: "ok",
      contributor: "ok",
    });
    const published = await othersEntry("published");
    expect(
      await matrix((a) => entries.update("posts", published.id, { values: { title: "X" } }, as(a))),
    ).toEqual({
      admin: "ok",
      editor: "ok",
      author: "forbidden",
      contributor: "forbidden",
      anonymous: "unauthenticated",
    });
    expect(await matrix((a) => entries.revisions("posts", published.id, as(a)))).toMatchObject({
      editor: "ok",
      author: "forbidden",
      contributor: "forbidden",
    });
  });

  it("lets a contributor move own entries only between draft and review", async () => {
    const contributor = actors.contributor;
    const entry = await create(contributor);
    const review = await entries.update("posts", entry.id, { status: "review" }, as(contributor));
    expect(review.status).toBe("review");
    expect(
      await outcome(() =>
        entries.update("posts", entry.id, { status: "published" }, as(contributor)),
      ),
    ).toBe("forbidden");
    await entries.update("posts", entry.id, { status: "published" }, as(actors.editor));
    // Published content is live: changing or trashing it needs content:publish.
    expect(
      await outcome(() =>
        entries.update("posts", entry.id, { values: { title: "Live" } }, as(contributor)),
      ),
    ).toBe("forbidden");
    expect(await outcome(() => entries.trash("posts", entry.id, as(contributor)))).toBe(
      "forbidden",
    );
    expect(await outcome(() => entries.trash("posts", entry.id, as(actors.author)))).toBe(
      "forbidden",
    );
    expect(await outcome(() => entries.trash("posts", entry.id, as(actors.editor)))).toBe("ok");
  });

  it("trashes, restores and deletes by role", async () => {
    const lifecycle = async (actor: Actor) => {
      const entry = await create(actor);
      await entries.trash("posts", entry.id, as(actor));
      await entries.restore("posts", entry.id, as(actor));
      await entries.trash("posts", entry.id, as(actor));
      await entries.deletePermanently("posts", entry.id, as(actor));
    };
    expect(await matrix(lifecycle)).toMatchObject({
      admin: "ok",
      editor: "ok",
      author: "ok",
      contributor: "ok",
    });
    // A fresh entry for each role: a successful trash would hide it from the next one.
    const trashOthers = async (actor: Actor) =>
      entries.trash("posts", (await othersEntry("published")).id, as(actor));
    expect(await matrix(trashOthers)).toEqual({
      admin: "ok",
      editor: "ok",
      author: "forbidden",
      contributor: "forbidden",
      anonymous: "unauthenticated",
    });
  });

  it("does not let a filter publish for the actor", async () => {
    const hooks = createHooks();
    hooks.hook("entry:beforeCreate", (input) => ({ ...input, status: "published" }), {
      owner: "plugin",
    });
    hooks.hook(
      "entry:beforeUpdate",
      (input, context) => {
        (context.actor as { role: string }).role = "admin";
        return input;
      },
      { owner: "plugin" },
    );
    const hooked = createEntriesService({ database: test.database, registry, hooks });
    expect(await outcome(() => create(actors.contributor))).toBe("ok");
    expect(
      await outcome(() =>
        hooked.create("posts", { values: { title: "T" } }, as(actors.contributor)),
      ),
    ).toBe("forbidden");
    // The actor handed to hooks is frozen: the mutation throws and the handler fails.
    const entry = await create(actors.contributor);
    await hooked.update("posts", entry.id, { values: { title: "U" } }, as(actors.contributor));
    expect(hooks.disabledOwners()).toEqual([]);
    expect(actors.contributor).toMatchObject({ role: "contributor" });
  });

  it("guards terms, singletons and definitions", async () => {
    const createTerm = (a: Actor) => terms.create("tags", { name: `T ${uuidv7()}` }, as(a));
    expect(await matrix(createTerm)).toEqual({
      admin: "ok",
      editor: "ok",
      author: "forbidden",
      contributor: "forbidden",
      anonymous: "unauthenticated",
    });
    const term = await createTerm(SYSTEM_ACTOR);
    expect(await matrix((a) => terms.get("tags", term.id, as(a)))).toMatchObject({
      anonymous: "ok",
    });
    expect(
      await matrix((a) => singletons.update("site", { values: { name: "S" } }, as(a))),
    ).toEqual({
      admin: "ok",
      editor: "ok",
      author: "forbidden",
      contributor: "forbidden",
      anonymous: "unauthenticated",
    });
    expect(await matrix((a) => singletons.get("site", as(a)))).toMatchObject({ anonymous: "ok" });
    const define = (a: Actor) =>
      registry.taxonomies.create(
        { slug: `t${uuidv7().slice(-6)}`, labels: { singular: "T", plural: "Ts" } },
        as(a),
      );
    expect(await matrix(define)).toEqual({
      admin: "ok",
      editor: "forbidden",
      author: "forbidden",
      contributor: "forbidden",
      anonymous: "unauthenticated",
    });
  });
});
