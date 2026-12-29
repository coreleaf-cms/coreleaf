# 0008. Typed hooks with fault isolation

- Status: Accepted
- Date: 2026-12-04

## Context

Hooks are what makes WordPress extensible, and also one of its weak points: hook names are strings without types or documentation, and one handler that throws (or hangs) can take the whole site down. The architecture keeps hooks everywhere but requires typed, self-documenting hooks, and that a failing hook is logged and deactivated while the site stays up.

Phase 1 builds the hooks of the entry lifecycle. Plugins arrive in phase 4, so the design must already know who owns each handler.

## Decision

### Hook map and kinds

- Hooks are built on `hookable`. `@coreleaf/core` exports a single **hook map type**: every hook name with its payload and return type. That type is the documentation: an unknown name or a wrong payload is a compile error.
- Names use `<subject>:<moment>`: `entry:beforeCreate`, `entry:afterCreate`, `entry:beforeUpdate`, `entry:afterUpdate`, `entry:beforeDelete`, `entry:afterDelete`, `entry:statusChange`…
- There are two kinds of hook:
  - **Actions** react to something that happened. They receive a read-only payload and return nothing.
  - **Filters** transform a value. Each handler receives the current value and returns the next one; the operation uses the final value. A filter's return value is validated with the same Zod schema as the original value, so a filter cannot introduce invalid data.
- Handlers run one after another, in registration order. The core calls them through `hookable`'s `callHookWith` with its own caller, which implements the isolation rules below.

### Order within an operation

For a write:

1. `before*` filters run on the input.
2. The result is validated.
3. The write happens in a transaction.
4. After the commit, `after*` actions run.

An error in an `after*` action never rolls back a committed write.

### Owners

Every handler is registered with an **owner**: `core` for the CMS itself, or a plugin name from phase 4. Handlers owned by `core` are not isolated: a core handler that throws is a bug in the CMS, and the operation fails with that error. The rest of this ADR applies to every other owner.

### Timeouts and cancellation

- Every handler receives an `AbortSignal` as part of its context. The signal is aborted when the handler's timeout expires, so the handler can stop its own work: pass it to `fetch`, check it between steps.
- Timeouts depend on the hook:
  - Hooks that run while rendering a public page: 1 second by default.
  - All other hooks: 5 seconds by default.
  - Both defaults are configurable per site.
- A timeout does **not** stop JavaScript running in the same process; it only stops waiting for it. Code that ignores the signal keeps running in the background, and a handler stuck in a synchronous loop still blocks the process. Real isolation only exists with the sandbox for marketplace plugins (phase 7). Plugin documentation must say this plainly.

### Fault isolation: circuit breaker

A handler **fails** when it throws, when its promise rejects, or when it exceeds its timeout. On each failure:

1. The error is logged with the hook name, the owner and the stack.
2. The failure is recorded against the owner.
3. The handler is skipped for that operation: a failed filter leaves the value unchanged, and the next handler runs.

One failure does not disable anything, because a transient error (a network call that fails once) must not switch off a healthy plugin. Instead, each owner has a **circuit breaker**:

- **When it trips:** when an owner accumulates N failures within a time window. The default is 5 failures in 10 minutes, and both numbers are configurable.
- **What happens:**
  - All of the owner's handlers are disabled.
  - The admin is notified (the notification center comes later; phase 1 records the event and exposes it through the API).
- **Persistence:**
  - In phase 1, there are no plugins: the breaker disables the owner's handlers in memory, and a restart registers them again.
  - From phase 4, tripping the breaker **deactivates the plugin**, and that state is persisted, as the architecture describes.

### Intentional rejection

A `before*` handler can **reject** an operation on purpose, for example a validation rule added by a plugin. It does so by throwing a `HookRejection`, which `@coreleaf/core` exports, with a message.

- The operation stops with a client error (4xx) that carries the message.
- A rejection is not a failure: it does not count toward the circuit breaker.

Any other error is a failure.

## Amendment (2026-12-04, phase 1 task 7)

- **Priority.** `hook(name, handler, { owner, priority })`: `priority` is a number, 10 by default; lower runs first, and equal priorities run in registration order. It is the WordPress model, and adding it later would change the order of existing plugins. `hookable` keeps the handlers; the CMS's own caller orders them.
- **Phase 1 hooks** are the entry lifecycle: `entry:beforeCreate` and `entry:beforeUpdate` (filters on the input), `entry:afterCreate`, `entry:afterUpdate`, `entry:beforeTrash`/`afterTrash`, `entry:beforeRestore`/`afterRestore`, `entry:beforeDelete`/`afterDelete` (permanent delete) and `entry:statusChange` (after any committed status change, `from` is `null` on create). The `before*` hooks of trash, restore and delete are actions that can only reject. Restoring a revision is an update with `reason: "restoreRevision"`. A read hook that filters an entry's output comes with rendering in phase 3.
- **`before*` hooks run outside the write transaction**, so a slow handler does not hold SQLite's write lock. Entries use optimistic concurrency for this: see "Concurrency" below.
- **`after*` hooks always run after the commit** and are awaited before the operation returns. A failure or a timeout there never turns the operation into an error: it is logged and counted, and the response is a success. A `HookRejection` in an `after*` hook cannot undo anything: it is a failure, logged with a warning that the rejection belongs in the matching `before*` hook.
- **A filter that returns an invalid value fails:** its result is discarded and the value stays as it was.
- **Each handler gets its own copy** of the payload or value, so it cannot change the service's state by mutation.
- **Breaker events** are kept in memory in phase 1 (the last 100, `hooks.events()`), exposed through the API in task 11. Failures are written to an injectable logger, `console` by default.
- **`HookRejection`** extends `CmsError` with the code `hook_rejected` (a 422 in the API).

### Concurrency

Because `before*` hooks run outside the transaction, the entry can change between the read the hooks see and the write. The last write must not silently win: two editors on the same entry would lose each other's changes. Entries use optimistic concurrency:

- `cms_entries.version` is an integer, 1 on create, incremented by every write.
- The `UPDATE` inside the transaction checks that `version` is still the one read before the hooks ran. If it moved, the operation stops with a `ConflictError` (409 in the API).
- The update input takes an optional `expectedVersion`. When present, it is compared too, before the hooks and at the write, so the admin learns that someone else saved while it was editing. Such a conflict is never retried.
- Without `expectedVersion`, a conflict that comes only from the race with the hooks is retried once: read again, run the `before*` hooks again and write. A second conflict is returned as an error.

## Consequences

- Hooks are discoverable from the types, and a plugin cannot subscribe to a hook that does not exist or receive a payload it did not expect.
- A broken plugin cannot break publishing: its effect is lost for the operations where it fails, and repeated failures switch it off and tell the admin. A flaky but healthy plugin survives occasional errors.
- The timeouts bound how long a request waits for hooks: the number of handlers times the timeout, in the worst case. They do not bound CPU use; only the sandbox does.
- Plugins must use `HookRejection` to stop an operation; a plain `throw` counts as a failure. Plugins should honor the `AbortSignal`.
