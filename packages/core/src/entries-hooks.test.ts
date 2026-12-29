import { openTestDatabase, type TestDatabase, testDialects } from "@coreleaf/db/testing";
import type { CollectionInput } from "@coreleaf/schema";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import { createEntriesService, type EntriesService } from "./entries.ts";
import { ConflictError } from "./errors.ts";
import { createHooks, type HookLogger, HookRejection, type Hooks } from "./hooks.ts";
import { createSchemaRegistry, type SchemaRegistry } from "./registry.ts";

const posts: CollectionInput = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "body", label: "Body", type: "text" },
  ],
};

describe.each(testDialects())("entry hooks on %s", (dialect) => {
  let test: TestDatabase;
  let registry: SchemaRegistry;
  let hooks: Hooks;
  let logger: { error: Mock<HookLogger["error"]>; warn: Mock<HookLogger["warn"]> };
  let entries: EntriesService;
  /** The same database without hooks: a second writer. */
  let other: EntriesService;

  beforeEach(async () => {
    test = await openTestDatabase(dialect);
    registry = await createSchemaRegistry({ database: test.database, collections: [posts] });
    logger = { error: vi.fn<HookLogger["error"]>(), warn: vi.fn<HookLogger["warn"]>() };
    hooks = createHooks({ logger });
    entries = createEntriesService({ database: test.database, registry, hooks });
    other = createEntriesService({ database: test.database, registry });
  });
  afterEach(async () => {
    await test.dispose();
  });

  it("runs create hooks in order around the write", async () => {
    const calls: string[] = [];
    hooks.hook(
      "entry:beforeCreate",
      (input, context) => {
        calls.push(`before:${context.collection}`);
        return { ...input, values: { ...input.values, body: "added" } };
      },
      { owner: "plugin" },
    );
    hooks.hook("entry:afterCreate", ({ entry }) => void calls.push(`after:${entry.slug}`), {
      owner: "plugin",
    });
    hooks.hook(
      "entry:statusChange",
      ({ from, to }) => void calls.push(`status:${String(from)}->${to}`),
      { owner: "plugin" },
    );
    const entry = await entries.create(
      "posts",
      { values: { title: "Hello" } },
      { actor: SYSTEM_ACTOR },
    );
    expect(entry.values).toMatchObject({ title: "Hello", body: "added" });
    expect(entry.version).toBe(1);
    expect(calls).toEqual(["before:posts", "after:hello", "status:null->draft"]);
  });

  it("validates what filters return", async () => {
    hooks.hook("entry:beforeCreate", () => ({ values: { title: 42 } }), { owner: "plugin" });
    hooks.hook(
      "entry:beforeCreate",
      (input) => ({ ...input, status: "bogus" }) as unknown as typeof input,
      { owner: "plugin" },
    );
    // The first filter passes the input schema but makes the entry invalid.
    await expect(
      entries.create("posts", { values: { title: "Hello" } }, { actor: SYSTEM_ACTOR }),
    ).rejects.toThrow();
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it("rejects operations from before* hooks, without writing", async () => {
    const entry = await entries.create(
      "posts",
      { values: { title: "Hello" } },
      { actor: SYSTEM_ACTOR },
    );
    hooks.hook(
      "entry:beforeTrash",
      () => {
        throw new HookRejection("Pinned posts cannot be trashed");
      },
      { owner: "plugin" },
    );
    await expect(entries.trash("posts", entry.id, { actor: SYSTEM_ACTOR })).rejects.toBeInstanceOf(
      HookRejection,
    );
    expect((await entries.get("posts", entry.id, { actor: SYSTEM_ACTOR })).deletedAt).toBeNull();
    expect(hooks.disabledOwners()).toEqual([]);
  });

  it("keeps committed writes when after* hooks fail", async () => {
    hooks.hook(
      "entry:afterUpdate",
      () => {
        throw new Error("webhook down");
      },
      { owner: "plugin" },
    );
    hooks.hook(
      "entry:afterDelete",
      () => {
        throw new HookRejection("too late");
      },
      { owner: "plugin" },
    );
    const entry = await entries.create(
      "posts",
      { values: { title: "Hello" } },
      { actor: SYSTEM_ACTOR },
    );
    const updated = await entries.update(
      "posts",
      entry.id,
      { values: { body: "x" } },
      { actor: SYSTEM_ACTOR },
    );
    expect(updated.version).toBe(2);
    await entries.trash("posts", entry.id, { actor: SYSTEM_ACTOR });
    await expect(
      entries.deletePermanently("posts", entry.id, { actor: SYSTEM_ACTOR }),
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it("reports status changes of updates, restores and revisions", async () => {
    const changes: string[] = [];
    const reasons: string[] = [];
    hooks.hook(
      "entry:statusChange",
      ({ from, to }) => void changes.push(`${String(from)}->${to}`),
      {
        owner: "plugin",
      },
    );
    hooks.hook("entry:afterUpdate", ({ reason }) => void reasons.push(reason), { owner: "plugin" });
    const entry = await entries.create(
      "posts",
      { values: { title: "Hello" } },
      { actor: SYSTEM_ACTOR },
    );
    await entries.update("posts", entry.id, { status: "published" }, { actor: SYSTEM_ACTOR });
    await entries.update(
      "posts",
      entry.id,
      { values: { body: "same status" } },
      { actor: SYSTEM_ACTOR },
    );
    await entries.trash("posts", entry.id, { actor: SYSTEM_ACTOR });
    await entries.restore("posts", entry.id, { actor: SYSTEM_ACTOR });
    const [revision] = await entries.revisions("posts", entry.id, { actor: SYSTEM_ACTOR });
    await entries.restoreRevision("posts", entry.id, revision?.id ?? "", { actor: SYSTEM_ACTOR });
    expect(changes).toEqual(["null->draft", "draft->published", "published->draft"]);
    expect(reasons).toEqual(["update", "update", "restoreRevision"]);
  });

  describe("optimistic concurrency", () => {
    it("refuses an update from a stale expectedVersion", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "Hello" } },
        { actor: SYSTEM_ACTOR },
      );
      await other.update(
        "posts",
        entry.id,
        { values: { body: "theirs" } },
        { actor: SYSTEM_ACTOR },
      );
      await expect(
        entries.update(
          "posts",
          entry.id,
          { values: { body: "mine" }, expectedVersion: 1 },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/changed by someone else: version 2, expected 1/);
      const saved = await entries.update(
        "posts",
        entry.id,
        {
          values: { body: "mine" },
          expectedVersion: 2,
        },
        { actor: SYSTEM_ACTOR },
      );
      expect(saved).toMatchObject({ version: 3, values: { body: "mine" } });
    });

    it("retries once when a write lands while the hooks run", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "Hello" } },
        { actor: SYSTEM_ACTOR },
      );
      let runs = 0;
      hooks.hook(
        "entry:beforeUpdate",
        async (input, { current }) => {
          runs += 1;
          if (runs === 1)
            await other.update(
              "posts",
              entry.id,
              { values: { title: "Theirs" } },
              { actor: SYSTEM_ACTOR },
            );
          return { ...input, values: { ...input.values, body: `seen v${current.version}` } };
        },
        { owner: "plugin" },
      );
      const saved = await entries.update(
        "posts",
        entry.id,
        { values: { body: "mine" } },
        { actor: SYSTEM_ACTOR },
      );
      expect(runs).toBe(2);
      expect(saved).toMatchObject({ version: 3, values: { title: "Theirs", body: "seen v2" } });
    });

    it("gives up after one retry", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "Hello" } },
        { actor: SYSTEM_ACTOR },
      );
      let runs = 0;
      hooks.hook(
        "entry:beforeUpdate",
        async (input) => {
          runs += 1;
          await other.update(
            "posts",
            entry.id,
            { values: { title: `Theirs ${runs}` } },
            { actor: SYSTEM_ACTOR },
          );
          return input;
        },
        { owner: "plugin" },
      );
      const error = await entries
        .update("posts", entry.id, { values: { body: "mine" } }, { actor: SYSTEM_ACTOR })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as Error).message).toMatch(/kept changing/);
      expect(runs).toBe(2);
    });

    it("does not retry when the editor sent expectedVersion", async () => {
      const entry = await entries.create(
        "posts",
        { values: { title: "Hello" } },
        { actor: SYSTEM_ACTOR },
      );
      let runs = 0;
      hooks.hook(
        "entry:beforeUpdate",
        async (input) => {
          runs += 1;
          await other.update(
            "posts",
            entry.id,
            { values: { title: "Theirs" } },
            { actor: SYSTEM_ACTOR },
          );
          return input;
        },
        { owner: "plugin" },
      );
      await expect(
        entries.update(
          "posts",
          entry.id,
          { values: { body: "mine" }, expectedVersion: 1 },
          { actor: SYSTEM_ACTOR },
        ),
      ).rejects.toThrow(/while saving \(expected version 1\)/);
      expect(runs).toBe(1);
    });
  });
});
