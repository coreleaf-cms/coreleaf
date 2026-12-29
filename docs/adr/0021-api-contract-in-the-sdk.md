# 0021. API contract in the SDK

- Status: Accepted
- Date: 2026-12-05
- Amended: 2026-12-05 (service inputs in `@coreleaf/schema`; route contracts as data)

## Context

The HTTP API's request and response schemas are declared in the route registry of `apps/server` (ADR 0017). The admin needs the same schemas to type its requests and validate its forms, but packages cannot import an app's internals, and the admin must not pull Hono, the database or the core into the browser. Phase 6 will document a headless client.

## Decision

- The API's schemas move to `@coreleaf/sdk`: the request and response schemas of every route, the error shape (`ErrorBodySchema`) and the error codes.
- `@coreleaf/sdk` also exports a small typed client on top of `fetch` (`createClient({ baseUrl, fetch? })`), which the admin uses with its cookie session. It is the same package that phase 6 documents as the headless client.
- The server imports those schemas into its route registry, so each route is still declared once, and the coverage test of ADR 0017 still passes.
- `@coreleaf/sdk` depends only on `zod` and `@coreleaf/schema`. It runs in browsers, so it imports no `node:` modules either. A test fails if its manifest or its source imports Hono, `@coreleaf/db`, `@coreleaf/core`, `@coreleaf/server` or a `node:` module.

## Consequences

- A change to a request or response is a change to `@coreleaf/sdk`, versioned with Changesets, and the admin sees it at compile time.
- The generic routes (ADR 0017) have generic schemas in the SDK; entry values stay typed per collection through `collectionToEntrySchema()` from `@coreleaf/schema`.
- OpenAPI (phase 6) can be generated from the same schemas.

## Amendment (2026-12-05, phase 2 task 2)

### Service inputs live in `@coreleaf/schema`

The request bodies of several routes are the inputs of the core's services (`CreateEntryInputSchema`, `UpdateEntryInputSchema`, `UpdateSingletonInputSchema`, `CreateTermInputSchema`, `UpdateTermInputSchema`, `CreateUserInputSchema`, `UpdateUserInputSchema`, `PasswordSchema`). They were declared in `@coreleaf/core`, which the SDK cannot import, and copying them would give the API two sources of truth.

- They move to `@coreleaf/schema`. The core validates with them and the SDK reuses them as request bodies.
- Dependencies go one way: `@coreleaf/schema` ← `@coreleaf/core`, `@coreleaf/schema` ← `@coreleaf/sdk`. The core never depends on the SDK.
- `@coreleaf/schema` holds domain contracts and knows nothing about HTTP: no methods, status codes or paths. A test in `@coreleaf/schema` fails if its manifest or its source imports Hono, Better Auth, a `node:` module or another workspace package, or if its source declares an HTTP method or an `/api/` path.

### Route contracts as data

- Each route of the API is a contract in `@coreleaf/sdk`, declared with `defineRoute()`: method, path, summary, and the schemas of its params, query, body and response. They are grouped by area in `api` (`api.entries.update`, `api.schema.collections.create`) and listed in `API_ROUTES`.
- The server adds only who may call the route and what it does: `routes.implement(api.entries.update, { access, handler, variants })`. The per-definition variants (OpenAPI, phase 6) stay in the server, because they come from the schema registry of the core.
- The coverage test checks both directions: every contract of `API_ROUTES` has exactly one implementation in the server, and every route of the server has a contract, except `/api/auth/*` (Better Auth), `/media/*` (files) and `/admin/*` (the admin's build).
- `@coreleaf/sdk` declares the error codes and their HTTP status (`ERROR_STATUS`); the server maps its errors to them.
- The OpenAPI generator of phase 6 reads the same contracts.

### The client

- `createClient({ baseUrl?, fetch?, credentials?, headers? })` returns `request(contract, { params, query, body })`: the inputs are typed by the contract, the path is filled and encoded, and the response is checked against the contract's schema before it is returned with its output type. `auth.signIn()` and `auth.signOut()` call Better Auth, outside the contract.
- A failure is an `ApiError` with the API's `status`, `code`, `message`, `issues` and `details`. The client adds three codes of its own: `network` (no response, `status` 0), `invalid_response` (a response that does not match the contract) and `unknown` (an error outside the API's shape).
- `fieldErrors(error)` maps an error to a form: an issue at `["body", …path]` belongs to the field `path` (dot-separated); any other issue, and any error without issues, belongs to the form as a whole.

## Amendment (2026-12-14, phase 4 task 3)

- The entry's and the media item's response contracts (`EntryResponseSchema`, `EntryRouteSchema`, `MediaResponseSchema`, `AuthorSchema`, `ValuesSchema`) move to `@coreleaf/schema` (`responses.ts`), as the inputs did in phase 2. The SDK re-exports them under the same names, so its routes and clients are unchanged.
- Plugins need them: `@coreleaf/plugin-kit`'s `content` and `media` return `EntryResponse` and `MediaResponse`, and take `EntryListInput` and `MediaListInput`, the REST API's simple filters typed instead of strings (at most 100 items a page). The core builds those shapes with responders the server gives (author profiles, routes, URLs), as it does for template data, so a plugin, the REST API and templates see one shape.
