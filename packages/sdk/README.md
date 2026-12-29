# @coreleaf/sdk

The contract of the CMS's HTTP API, shared by the server, the admin and headless clients ([ADR 0021](../../docs/adr/0021-api-contract-in-the-sdk.md)).

- `api`: every route as data (method, path, and the schemas of its params, query, body and response), grouped by area: `api.entries.update`, `api.schema.collections.create`. `API_ROUTES` lists them.
- `ErrorBodySchema`, `ERROR_CODES` and `ERROR_STATUS`: the error shape of every response (ADR 0017).
- The response schemas (`EntryResponseSchema`, `MediaResponseSchema`…) and the shared query schemas (`PaginationQuerySchema`, `ConfirmQuerySchema`).

- `createClient({ baseUrl?, fetch? })`: a typed client on `fetch`. `request(api.entries.update, { params, body })` types its inputs from the contract and checks the response against it; failures are an `ApiError` (`status`, `code`, `message`, `issues`, `details`).
- `fieldErrors(error)`: the issues under `body` by form field (`values.title`), the rest for the form.

It depends only on `zod` and `@coreleaf/schema`, and imports no `node:` module, so it runs in browsers. A test fails if it depends on Hono, Better Auth, `@coreleaf/db`, `@coreleaf/core` or `coreleaf`.
