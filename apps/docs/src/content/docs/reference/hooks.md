---
title: "Hooks"
description: "Every hook of the CMS: filters that change a value, actions that react to one."
sidebar:
  order: 2
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`packages/core/src/hooks.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/core/src/hooks.ts). Do not edit it: change the source and run it again.
:::

A filter receives a value and returns it, changed or not; an action receives a payload and returns nothing. A `before` hook may reject the operation by throwing; an `after` hook runs once the change is committed, and its failures are logged without undoing it. Handlers run in priority order with a timeout, and an owner that keeps failing is disabled by the circuit breaker. See [ADR 0008](https://github.com/coreleaf-cms/coreleaf/blob/main/docs/adr/0008-typed-hooks-with-fault-isolation.md).

| Hook | Kind | Moment | What it is |
| --- | --- | --- | --- |
| `entry:beforeCreate` | filter | before | Before an entry is created: transforms the input. Runs before validation. |
| `entry:afterCreate` | action | after | After an entry is created and committed. |
| `entry:beforeUpdate` | filter | before | Before an entry is changed: transforms the input. `current` is the entry as read before the hooks run (ADR 0008: optimistic concurrency). |
| `entry:afterUpdate` | action | after | After an entry is changed and committed. |
| `entry:beforeTrash` | action | before | Before an entry goes to the trash: can reject the operation. |
| `entry:afterTrash` | action | after | After an entry went to the trash and the change was committed. |
| `entry:beforeRestore` | action | before | Before an entry is taken out of the trash: can reject the operation. |
| `entry:afterRestore` | action | after | After an entry was taken out of the trash (as a draft) and committed. |
| `entry:beforeDelete` | action | before | Before an entry is deleted for good: can reject the operation. |
| `entry:afterDelete` | action | after | After an entry was deleted for good and committed. `entry` is its last state. |
| `entry:statusChange` | action | after | After a committed change of status, in any operation: create (`from` is `null`), update, restore from the trash or restore of a revision. |
