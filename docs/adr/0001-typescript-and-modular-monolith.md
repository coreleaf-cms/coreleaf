# 0001. TypeScript and modular monolith

- Status: Accepted
- Date: 2026-12-04

## Context

WordPress is a single PHP process where core, themes and plugins share one global namespace. That makes it easy to install and extend, but any code can reach into any other code, there are no types, and refactoring core is risky because nothing marks what is public.

We want to keep the "one thing to install and run" experience of a self-hosted CMS while getting enforceable boundaries and end-to-end types, from the database to the admin and the headless SDK.

## Decision

- The CMS is written in **TypeScript** (strict mode, TypeScript 7) and runs on **Node 24 LTS**.
- It is a **modular monolith**: one deployable process (`apps/server`) composed of workspace packages (`@coreleaf/schema`, `@coreleaf/core`, `@coreleaf/db`, `@coreleaf/render`, …) in a pnpm + Turborepo monorepo.
- Each package exposes a public API through explicit `exports` in its `package.json`. Importing another package's internals is forbidden; module boundaries are the package boundaries.
- `@coreleaf/core` has no HTTP dependency. Transports (HTTP via Hono, CLI, tests) are adapters around it.
- Contracts live in `@coreleaf/schema` as Zod schemas; TypeScript types are inferred from them, never written twice.

## Consequences

- One process to deploy, back up and debug; no network hops between modules.
- Boundaries are enforced by package resolution instead of discipline alone, and packages can be extracted or published later without rewriting imports.
- Runtime validation and static types share one source (Zod), so external input (requests, manifests, plugin data) is always validated.
- Everything shares one Node version and one event loop: CPU-heavy work needs worker threads or a job queue, which is a later decision.
- Packages must be designed with a stable public surface from day one, which adds some upfront cost.
