import type { CreateEntryInput, EntryStatus, UpdateEntryInput } from "@coreleaf/schema";
import { Hookable, type HookCallback } from "hookable";
import type { z } from "zod";
import type { Actor } from "./access.ts";
import type { Entry } from "./entries.ts";
import { CmsError } from "./errors.ts";

/**
 * Typed hooks with fault isolation (ADR 0008).
 *
 * - `before*` hooks run before the write, outside its transaction. Filters
 *   transform the input; actions can only reject the operation with
 *   `HookRejection`.
 * - `after*` hooks and `entry:statusChange` always run after the commit. They
 *   never turn the operation into an error: a failure is logged and counted,
 *   and a `HookRejection` there is a failure too, since nothing can be undone.
 */

/** A hook that transforms a value: each handler returns the next value. */
export interface FilterHook<Value, Context> {
  kind: "filter";
  value: Value;
  context: Context;
}

/** A hook that reacts to an operation and returns nothing. */
export interface ActionHook<Payload> {
  kind: "action";
  payload: Payload;
}

export interface EntryHookContext {
  /** Slug of the collection. */
  collection: string;
  /** Who makes the change. Frozen: a handler cannot change its role (ADR 0009). */
  actor: Actor;
}

export type UpdateReason = "update" | "restoreRevision";

/** Every hook of the CMS with its payload. The type is the documentation. */
export interface HookMap {
  /** Before an entry is created: transforms the input. Runs before validation. */
  "entry:beforeCreate": FilterHook<CreateEntryInput, EntryHookContext>;
  /** After an entry is created and committed. */
  "entry:afterCreate": ActionHook<EntryHookContext & { entry: Entry }>;
  /**
   * Before an entry is changed: transforms the input. `current` is the entry
   * as read before the hooks run (ADR 0008: optimistic concurrency).
   */
  "entry:beforeUpdate": FilterHook<
    UpdateEntryInput,
    EntryHookContext & { current: Entry; reason: UpdateReason }
  >;
  /** After an entry is changed and committed. */
  "entry:afterUpdate": ActionHook<
    EntryHookContext & { previous: Entry; entry: Entry; reason: UpdateReason }
  >;
  /** Before an entry goes to the trash: can reject the operation. */
  "entry:beforeTrash": ActionHook<EntryHookContext & { entry: Entry }>;
  /** After an entry went to the trash and the change was committed. */
  "entry:afterTrash": ActionHook<EntryHookContext & { entry: Entry }>;
  /** Before an entry is taken out of the trash: can reject the operation. */
  "entry:beforeRestore": ActionHook<EntryHookContext & { entry: Entry }>;
  /** After an entry was taken out of the trash (as a draft) and committed. */
  "entry:afterRestore": ActionHook<EntryHookContext & { entry: Entry }>;
  /** Before an entry is deleted for good: can reject the operation. */
  "entry:beforeDelete": ActionHook<EntryHookContext & { entry: Entry }>;
  /** After an entry was deleted for good and committed. `entry` is its last state. */
  "entry:afterDelete": ActionHook<EntryHookContext & { entry: Entry }>;
  /**
   * After a committed change of status, in any operation: create (`from` is
   * `null`), update, restore from the trash or restore of a revision.
   */
  "entry:statusChange": ActionHook<
    EntryHookContext & { entry: Entry; from: EntryStatus | null; to: EntryStatus }
  >;
}

export type HookName = keyof HookMap;
export type FilterName = {
  [N in HookName]: HookMap[N] extends FilterHook<unknown, unknown> ? N : never;
}[HookName];
export type ActionName = Exclude<HookName, FilterName>;

type ValueOf<N extends FilterName> = HookMap[N] extends FilterHook<infer V, unknown> ? V : never;
type ContextOf<N extends FilterName> = HookMap[N] extends FilterHook<unknown, infer C> ? C : never;
type PayloadOf<N extends ActionName> = HookMap[N] extends ActionHook<infer P> ? P : never;

/** What every handler receives besides its payload. */
export interface HandlerContext {
  hook: HookName;
  owner: string;
  /** Aborted when the handler's timeout expires; pass it on (`fetch`) or check it. */
  signal: AbortSignal;
}

export type HookHandler<N extends HookName> = N extends FilterName
  ? (
      value: ValueOf<N>,
      context: ContextOf<N>,
      handler: HandlerContext,
    ) => ValueOf<N> | Promise<ValueOf<N>>
  : N extends ActionName
    ? (payload: PayloadOf<N>, handler: HandlerContext) => void | Promise<void>
    : never;

/** When each hook runs, and whether it runs while rendering a public page. */
export const HOOK_TIMING: Record<HookName, { moment: "before" | "after"; render: boolean }> = {
  "entry:beforeCreate": { moment: "before", render: false },
  "entry:afterCreate": { moment: "after", render: false },
  "entry:beforeUpdate": { moment: "before", render: false },
  "entry:afterUpdate": { moment: "after", render: false },
  "entry:beforeTrash": { moment: "before", render: false },
  "entry:afterTrash": { moment: "after", render: false },
  "entry:beforeRestore": { moment: "before", render: false },
  "entry:afterRestore": { moment: "after", render: false },
  "entry:beforeDelete": { moment: "before", render: false },
  "entry:afterDelete": { moment: "after", render: false },
  "entry:statusChange": { moment: "after", render: false },
};

/**
 * Thrown by a `before*` handler to stop the operation on purpose. It is not
 * a failure: it does not count toward the circuit breaker (ADR 0008).
 */
export class HookRejection extends CmsError {
  constructor(message: string) {
    super("hook_rejected", message);
  }
}

/** The owner of the CMS's own handlers; they are not isolated. */
export const CORE_OWNER = "core";

export interface HookLogger {
  error(message: string, details: Record<string, unknown>): void;
  warn(message: string, details: Record<string, unknown>): void;
}

export interface BreakerEvent {
  type: "breakerTripped";
  owner: string;
  /** ISO date-time. */
  at: string;
  failures: number;
  /** The message of the failure that tripped the breaker. */
  lastError: string;
}

export interface HooksOptions {
  /** Milliseconds. Defaults: 1000 for public rendering, 5000 for the rest (ADR 0008). */
  timeouts?: { render?: number | undefined; default?: number | undefined } | undefined;
  /** Defaults: 5 failures in 10 minutes. */
  breaker?: { failures?: number | undefined; windowMs?: number | undefined } | undefined;
  logger?: HookLogger | undefined;
  /** Events kept in memory. Default: 100. */
  eventLimit?: number | undefined;
  /** Clock, for tests. */
  now?: (() => Date) | undefined;
}

export interface HookOptions {
  /** `core` or a plugin name. */
  owner: string;
  /** Lower runs first. Default: 10; equal priorities run in registration order. */
  priority?: number | undefined;
}

export interface Hooks {
  /** Registers a handler; returns a function that removes it. */
  hook<N extends HookName>(name: N, handler: HookHandler<N>, options: HookOptions): () => void;
  /**
   * Runs a filter. Each handler's return value is checked with `schema`; an
   * invalid value is a failure and leaves the value unchanged.
   */
  callFilter<N extends FilterName>(
    name: N,
    value: ValueOf<N>,
    context: ContextOf<N>,
    schema?: z.ZodType,
  ): Promise<ValueOf<N>>;
  /** Runs an action. `after*` actions never throw for isolated owners. */
  callAction<N extends ActionName>(name: N, payload: PayloadOf<N>): Promise<void>;
  /**
   * Runs a plugin's own function outside a hook, such as the fields of a
   * public form (ADR 0040), as its handlers run: with the default timeout,
   * and a throw or a timeout counted toward its circuit breaker, then thrown
   * again. An owner the breaker disabled is not run: it throws.
   */
  guard<T>(
    owner: string,
    what: string,
    invoke: (signal: AbortSignal) => T | Promise<T>,
  ): Promise<T>;
  /** Owners whose handlers the circuit breaker disabled. */
  disabledOwners(): string[];
  /** Circuit breaker events, oldest first. */
  events(): BreakerEvent[];
}

interface Registration {
  name: HookName;
  owner: string;
  priority: number;
  sequence: number;
  handler: (...args: never[]) => unknown;
}

const consoleLogger: HookLogger = {
  error: (message, details) => console.error(message, details),
  warn: (message, details) => console.warn(message, details),
};

/**
 * A copy of a payload for one handler, so it cannot change the service's
 * state; its `actor` is frozen, so it cannot raise its own permissions.
 */
function isolated<T>(value: T): T {
  const copy = structuredClone(value);
  if (typeof copy === "object" && copy !== null && "actor" in copy) Object.freeze(copy.actor);
  return copy;
}

class HookTimeout extends Error {
  constructor(ms: number) {
    super(`Timed out after ${ms} ms`);
  }
}

export function createHooks(options: HooksOptions = {}): Hooks {
  // The real handlers live in `registrations`; hookable holds argument-less stubs.
  const hookable = new Hookable<Record<HookName, () => void>>();
  const registrations = new WeakMap<HookCallback, Registration>();
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? consoleLogger;
  const renderTimeout = options.timeouts?.render ?? 1000;
  const defaultTimeout = options.timeouts?.default ?? 5000;
  const maxFailures = options.breaker?.failures ?? 5;
  const windowMs = options.breaker?.windowMs ?? 10 * 60 * 1000;
  const eventLimit = options.eventLimit ?? 100;
  const failures = new Map<string, number[]>();
  const disabled = new Set<string>();
  const events: BreakerEvent[] = [];
  let sequence = 0;

  function fail(name: string, owner: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`Hook handler failed: ${name} (${owner})`, {
      hook: name,
      owner,
      error: message,
      stack: error instanceof Error ? error.stack : undefined,
    });
    const time = now().getTime();
    const recent = (failures.get(owner) ?? []).filter((t) => t > time - windowMs);
    recent.push(time);
    failures.set(owner, recent);
    if (recent.length >= maxFailures && !disabled.has(owner)) {
      disabled.add(owner);
      events.push({
        type: "breakerTripped",
        owner,
        at: new Date(time).toISOString(),
        failures: recent.length,
        lastError: message,
      });
      if (events.length > eventLimit) events.splice(0, events.length - eventLimit);
      logger.warn(`Circuit breaker tripped: the handlers of "${owner}" are disabled`, {
        owner,
        failures: recent.length,
      });
    }
  }

  /** Handlers of a hook by priority, then registration order; disabled owners skipped. */
  function ordered(handlers: HookCallback[]): Registration[] {
    return handlers
      .flatMap((h) => {
        const registration = registrations.get(h);
        return registration === undefined ? [] : [registration];
      })
      .filter((r) => !disabled.has(r.owner))
      .sort((a, b) => a.priority - b.priority || a.sequence - b.sequence);
  }

  /**
   * Runs one handler with its timeout. Returns `{ ok: false }` when an
   * isolated handler failed; rethrows rejections from `before*` hooks and
   * every error of `core` handlers.
   */
  async function run<T>(
    registration: Registration,
    invoke: (signal: AbortSignal) => T | Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    const { name, owner } = registration;
    const timing = HOOK_TIMING[name];
    const controller = new AbortController();
    if (owner === CORE_OWNER) return { ok: true, value: await invoke(controller.signal) };
    const ms = timing.render ? renderTimeout : defaultTimeout;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new HookTimeout(ms);
        controller.abort(error);
        reject(error);
      }, ms);
    });
    try {
      const value = await Promise.race([
        new Promise<T>((resolve) => resolve(invoke(controller.signal))),
        timeout,
      ]);
      return { ok: true, value };
    } catch (error) {
      if (error instanceof HookRejection) {
        if (timing.moment === "before") throw error;
        logger.warn(
          `HookRejection in ${name} (${owner}) cannot undo a committed operation; reject in the matching before* hook instead`,
          { hook: name, owner, error: error.message },
        );
      }
      fail(name, owner, error);
      return { ok: false };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    hook(name, handler, hookOptions) {
      const stub = (): void => undefined;
      sequence += 1;
      registrations.set(stub, {
        name,
        owner: hookOptions.owner,
        priority: hookOptions.priority ?? 10,
        sequence,
        handler: handler as (...args: never[]) => unknown,
      });
      return hookable.hook(name, stub);
    },

    callFilter(name, value, context, schema) {
      return hookable.callHookWith(
        async (handlers) => {
          let current = value;
          for (const registration of ordered(handlers)) {
            const handler = registration.handler as unknown as (
              value: unknown,
              context: unknown,
              handlerContext: HandlerContext,
            ) => unknown;
            const result = await run(registration, (signal) =>
              handler(structuredClone(current), isolated(context), {
                hook: name,
                owner: registration.owner,
                signal,
              }),
            );
            if (!result.ok) continue;
            if (schema !== undefined && registration.owner !== CORE_OWNER) {
              const parsed = schema.safeParse(result.value);
              if (!parsed.success) {
                fail(
                  name,
                  registration.owner,
                  new Error(`Invalid value returned: ${parsed.error.message}`),
                );
                continue;
              }
            }
            current = result.value as typeof current;
          }
          return current;
        },
        name as HookName,
        [],
      );
    },

    callAction(name, payload) {
      return hookable.callHookWith(
        async (handlers) => {
          for (const registration of ordered(handlers)) {
            const handler = registration.handler as unknown as (
              payload: unknown,
              handlerContext: HandlerContext,
            ) => unknown;
            await run(registration, (signal) =>
              handler(isolated(payload), { hook: name, owner: registration.owner, signal }),
            );
          }
        },
        name as HookName,
        [],
      );
    },

    async guard(owner, what, invoke) {
      if (disabled.has(owner)) {
        throw new Error(`The circuit breaker disabled "${owner}": ${what} did not run`);
      }
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new HookTimeout(defaultTimeout);
          controller.abort(error);
          reject(error);
        }, defaultTimeout);
      });
      try {
        // A throw of `invoke` itself, before any promise, is caught here too.
        return await Promise.race([
          Promise.resolve().then(() => invoke(controller.signal)),
          timeout,
        ]);
      } catch (error) {
        fail(what, owner, error);
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },

    disabledOwners: () => [...disabled],
    events: () => [...events],
  };
}
