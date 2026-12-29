import { type CreateEntryInput, CreateEntryInputSchema } from "@coreleaf/schema";
import { describe, expect, it, vi } from "vitest";
import { SYSTEM_ACTOR } from "./access.ts";
import type { Entry } from "./entries.ts";
import {
  CORE_OWNER,
  createHooks,
  type HookLogger,
  HookRejection,
  type HooksOptions,
} from "./hooks.ts";

const context = { collection: "posts", actor: SYSTEM_ACTOR };

function setup(options: HooksOptions = {}) {
  const logger = { error: vi.fn(), warn: vi.fn() } satisfies HookLogger;
  let clock = new Date("2026-12-04T12:00:00.000Z");
  const hooks = createHooks({ logger, now: () => clock, ...options });
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };
  return { hooks, logger, advance };
}

const entry = { id: "e1", status: "draft" } as unknown as Entry;
const create = (title: string): CreateEntryInput => ({ values: { title } });
const titleOf = (input: CreateEntryInput) =>
  String((input.values as { title?: unknown } | undefined)?.title);

describe("hooks", () => {
  it("runs filters by priority, then registration order", async () => {
    const { hooks } = setup();
    const append = (suffix: string) => (input: CreateEntryInput) => ({
      ...input,
      values: { title: `${titleOf(input)}${suffix}` },
    });
    hooks.hook("entry:beforeCreate", append("-b"), { owner: "plugin" });
    hooks.hook("entry:beforeCreate", append("-a"), { owner: "plugin", priority: 5 });
    hooks.hook("entry:beforeCreate", append("-c"), { owner: "other" });
    hooks.hook("entry:beforeCreate", append("-z"), { owner: "plugin", priority: 20 });
    const result = await hooks.callFilter("entry:beforeCreate", create("t"), context);
    expect(titleOf(result)).toBe("t-a-b-c-z");
  });

  it("removes handlers", async () => {
    const { hooks } = setup();
    const remove = hooks.hook("entry:beforeCreate", () => create("changed"), { owner: "plugin" });
    remove();
    expect(titleOf(await hooks.callFilter("entry:beforeCreate", create("t"), context))).toBe("t");
  });

  it("skips a failing filter and keeps the value", async () => {
    const { hooks, logger } = setup();
    hooks.hook(
      "entry:beforeCreate",
      () => {
        throw new Error("boom");
      },
      { owner: "broken" },
    );
    hooks.hook("entry:beforeCreate", async () => Promise.reject(new Error("async boom")), {
      owner: "broken",
    });
    hooks.hook("entry:beforeCreate", (input) => ({ ...input, slug: "kept" }), { owner: "fine" });
    const result = await hooks.callFilter("entry:beforeCreate", create("t"), context);
    expect(result).toEqual({ values: { title: "t" }, slug: "kept" });
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error.mock.calls[0]?.[1]).toMatchObject({
      hook: "entry:beforeCreate",
      owner: "broken",
      error: "boom",
    });
  });

  it("refuses invalid filter results", async () => {
    const { hooks, logger } = setup();
    hooks.hook("entry:beforeCreate", () => ({ status: "nope" }) as unknown as CreateEntryInput, {
      owner: "plugin",
    });
    const result = await hooks.callFilter(
      "entry:beforeCreate",
      create("t"),
      context,
      CreateEntryInputSchema,
    );
    expect(result).toEqual(create("t"));
    expect(logger.error.mock.calls[0]?.[1]).toMatchObject({ owner: "plugin" });
  });

  it("aborts handlers at their timeout", async () => {
    const { hooks } = setup({ timeouts: { default: 20 } });
    let aborted: unknown;
    hooks.hook(
      "entry:afterCreate",
      (_, { signal }) =>
        new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = signal.reason;
            resolve();
          });
        }),
      { owner: "slow" },
    );
    const ran = vi.fn();
    hooks.hook("entry:afterCreate", ran, { owner: "fast" });
    await hooks.callAction("entry:afterCreate", { ...context, entry });
    expect(String(aborted)).toMatch(/Timed out after 20 ms/);
    expect(ran).toHaveBeenCalledOnce();
  });

  it("stops before* operations on HookRejection without counting a failure", async () => {
    const { hooks, logger } = setup({ breaker: { failures: 1 } });
    hooks.hook(
      "entry:beforeTrash",
      () => {
        throw new HookRejection("Locked");
      },
      { owner: "plugin" },
    );
    await expect(hooks.callAction("entry:beforeTrash", { ...context, entry })).rejects.toThrow(
      "Locked",
    );
    expect(logger.error).not.toHaveBeenCalled();
    expect(hooks.disabledOwners()).toEqual([]);
  });

  it("treats HookRejection in after* as a failure that does not throw", async () => {
    const { hooks, logger } = setup();
    hooks.hook(
      "entry:afterTrash",
      () => {
        throw new HookRejection("Too late");
      },
      { owner: "plugin" },
    );
    await expect(
      hooks.callAction("entry:afterTrash", { ...context, entry }),
    ).resolves.toBeUndefined();
    expect(logger.warn.mock.calls[0]?.[0]).toMatch(/reject in the matching before\* hook/);
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it("does not isolate core handlers", async () => {
    const { hooks } = setup();
    hooks.hook(
      "entry:afterCreate",
      () => {
        throw new Error("core bug");
      },
      { owner: CORE_OWNER },
    );
    await expect(hooks.callAction("entry:afterCreate", { ...context, entry })).rejects.toThrow(
      "core bug",
    );
  });

  it("disables every handler of an owner after N failures in the window", async () => {
    const { hooks, advance } = setup({ breaker: { failures: 3, windowMs: 60_000 } });
    const failing = vi.fn(() => {
      throw new Error("flaky");
    });
    const other = vi.fn();
    hooks.hook("entry:afterUpdate", failing, { owner: "plugin" });
    hooks.hook("entry:afterTrash", other, { owner: "plugin" });
    const payload = { ...context, previous: entry, entry, reason: "update" as const };

    await hooks.callAction("entry:afterUpdate", payload);
    advance(61_000); // the first failure leaves the window
    await hooks.callAction("entry:afterUpdate", payload);
    await hooks.callAction("entry:afterUpdate", payload);
    expect(hooks.disabledOwners()).toEqual([]);
    await hooks.callAction("entry:afterUpdate", payload);
    expect(hooks.disabledOwners()).toEqual(["plugin"]);
    expect(hooks.events()).toEqual([
      {
        type: "breakerTripped",
        owner: "plugin",
        at: "2026-12-04T12:01:01.000Z",
        failures: 3,
        lastError: "flaky",
      },
    ]);

    await hooks.callAction("entry:afterUpdate", payload);
    await hooks.callAction("entry:afterTrash", { ...context, entry });
    expect(failing).toHaveBeenCalledTimes(4);
    expect(other).not.toHaveBeenCalled();
  });

  it("gives each handler its own copy of the payload", async () => {
    const { hooks } = setup();
    hooks.hook(
      "entry:afterCreate",
      (payload) => {
        (payload.entry as { status: string }).status = "published";
      },
      { owner: "plugin" },
    );
    const payload = { ...context, entry: { ...entry } };
    await hooks.callAction("entry:afterCreate", payload);
    expect(payload.entry.status).toBe("draft");
  });

  it("only accepts known hooks with their payloads", () => {
    const { hooks } = setup();
    // @ts-expect-error: unknown hook name
    hooks.hook("entry:beforeSomething", () => undefined, { owner: "plugin" });
    hooks.hook(
      "entry:statusChange",
      // @ts-expect-error: a status change has no `values`
      (payload) => payload.values,
      { owner: "plugin" },
    );
  });
});

describe("hooks.guard: a plugin's own function outside a hook (ADR 0040)", () => {
  it("returns its value, and counts a throw or a timeout toward the breaker before throwing it", async () => {
    const { hooks, logger } = setup({ timeouts: { default: 20 }, breaker: { failures: 2 } });
    await expect(hooks.guard("acme", "the fields of form contact", () => 42)).resolves.toBe(42);
    await expect(
      hooks.guard("acme", "the fields of form contact", () => {
        throw new Error("Database down");
      }),
    ).rejects.toThrow("Database down");
    expect(logger.error).toHaveBeenCalledWith(
      "Hook handler failed: the fields of form contact (acme)",
      expect.objectContaining({ owner: "acme", error: "Database down" }),
    );
    let aborted = false;
    await expect(
      hooks.guard(
        "acme",
        "the fields of form contact",
        (signal) =>
          new Promise((resolve) => {
            signal.addEventListener("abort", () => {
              aborted = true;
            });
            setTimeout(resolve, 200);
          }),
      ),
    ).rejects.toThrow("Timed out after 20 ms");
    expect(aborted).toBe(true);
    // Two failures: the breaker trips, and the owner's functions no longer run.
    expect(hooks.disabledOwners()).toEqual(["acme"]);
    const never = vi.fn();
    await expect(hooks.guard("acme", "the fields of form contact", never)).rejects.toThrow(
      'The circuit breaker disabled "acme"',
    );
    expect(never).not.toHaveBeenCalled();
  });
});
