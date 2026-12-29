# 0014. Authentication with Better Auth

- Status: Accepted
- Date: 2026-12-04
- Amended: 2026-12-07 (passwords set by an admin must be changed; one's own account)

## Context

ADR 0009 keeps authorization in `@coreleaf/core` and leaves authentication to Better Auth: sign-in, sessions and the user table. Phase 1 has to wire Better Auth into the server without breaking the rules of the other ADRs: only `@coreleaf/db` imports Drizzle (ADR 0006), and on SQLite every statement goes through one queue per connection, so that no statement lands inside another writer's transaction.

Better Auth's official Drizzle adapter for Drizzle 1.0 is a separate package, and it would query Drizzle directly, outside that queue. A CMS also needs answers that Better Auth does not give: who creates the first admin, how users are created when sign-up is closed, and what happens to a deleted user's content.

## Decision

### Database adapter

- `@coreleaf/db` exports `authAdapter(database)`, a Better Auth adapter built with `createAdapterFactory` on the CMS executor. It runs every statement through the same queue and transactions as the rest of the CMS, so no new dependency is added.
- The adapter is generic over Better Auth's schema: tables and columns are the names the options give (`modelName`, `fieldName`), so Better Auth plugins added later (2FA, passkeys) work with their own tables. It implements the whole contract: every `where` operator, case-insensitive mode, `AND`/`OR`, `select`, sorting, limits and offsets, `count`, `updateMany`, `consumeOne` and `incrementOne` as single atomic statements, and transactions.
- It is tested with Better Auth's own adapter suites (`@better-auth/test-utils`, a dev dependency): normal, transactions, case-insensitive, auth flow and UUID ids, on SQLite and Postgres. The auth flow suite also runs on the real CMS tables.
- `authSchemaOptions` maps Better Auth's models to `cms_users`, `cms_sessions`, `cms_accounts` and `cms_verifications` and their snake_case columns, generates UUIDv7 ids, and declares `role` with `input: false`. Dates are stored as Drizzle stores them: milliseconds on SQLite, `timestamptz` on Postgres.

### Server

- Better Auth is mounted at `/api/auth/*` with email and password only. Public sign-up is disabled: users are created by an admin.
- The server turns the session into an `Actor` for the core (ADR 0009). Route handlers never use `SYSTEM_ACTOR`; a test fails if a route module imports it.
- Sign-in has Better Auth's built-in rate limiting, in memory in phase 1: 5 attempts per minute and client. The client address comes from the socket and reaches Better Auth in a header that the server sets and overwrites, so a client cannot pick its own address with `X-Forwarded-For`. Without an address, Better Auth would fall back to one bucket shared by everyone, which would let anyone lock every user out. Running behind a reverse proxy needs a trusted-proxy setting, which is future work.
- Session cookies are `httpOnly` and `sameSite=lax`, and `secure` in production (with the `__Secure-` prefix).
- `GET /api/me` returns the signed-in user's own account. The rest of the HTTP API comes with task 11 (ADR 0017).
- Configuration:
  - `CMS_AUTH_SECRET` is required, with at least 32 characters. If it is missing, the error says how to generate one.
  - `CMS_BASE_URL` is required with `NODE_ENV=production`, because cookies and trusted origins depend on it. In development it defaults to `http://localhost:<port>`.
  - `CMS_DATABASE_URL` defaults to SQLite in `./data/cms.db`.

### First admin

When `cms_users` is empty at boot and `CMS_ADMIN_EMAIL` and `CMS_ADMIN_PASSWORD` are set, the server creates that admin. The password must meet the minimum length, and the log warns to remove `CMS_ADMIN_PASSWORD` from the environment. With users already present, the variables are ignored. A web installer like WordPress's comes later.

### Users

A users service in `@coreleaf/core`, guarded by `users:manage`:

- **Create:** an admin creates users with a role and a password, hashed with Better Auth's hasher.
- **Delete:** a user with entries can only be deleted with `reassignTo`, another user who inherits the content, as in WordPress. A user without entries is deleted directly.
- **Last admin:** the last admin cannot lose the role or be deleted.
- **Sessions:** changing a user's role or deleting the user revokes their active sessions.
- **Password reset:** there is no email in phase 1, so a password reset is an admin action, plus a CLI command for when the only admin forgets theirs.

## Consequences

- One authorization model and one data access layer: Better Auth never reaches the database around the CMS.
- Behind a reverse proxy, every request comes from the proxy's address until the trusted-proxy setting exists, so the sign-in limit becomes global; deployments behind a proxy should wait for that setting or raise the limit.
- The adapter is CMS code to maintain. The official suites catch regressions when Better Auth is upgraded.
- Closed sign-up and the admin bootstrap make a fresh install safe by default; there is no window where anyone can register as the first user.

## Amendment (2026-12-07, phase 2 task 10)

### Context

Without email, an admin sets a user's password and tells them. Until the user replaces it, two people know it. Users also need to change their own name and password, which `users:manage` does not allow.

### Decision

- **Must change password.** `cms_users.must_change_password` (a Better Auth additional field, `input: false`) is set when an admin sets another user's password, and when a user creates another user's account (whose password they chose); setting it ends every session of that user. Setting one's own password, the installer's owner and accounts the system creates (the CLI) do not set it. The admin opens only the password change and sign-out until it is cleared.
- **The gate.** While it is set, the API answers 403 `password_change_required` to everything but `GET /api/me` and `POST /api/me/password`, and Better Auth's endpoints refuse everything but signing in, reading the session and signing out.
- **One's own account.** `PATCH /api/me` changes one's own name, for every role. `POST /api/me/password` changes one's own password with the current one: the server calls Better Auth's `changePassword` with `revokeOtherSessions`, so Better Auth verifies and stores it and starts a new session for this browser; then the flag is cleared. A wrong current password is a validation error on `currentPassword`.
- **One's own role and account.** Nobody removes their own admin role or deletes their own account; another admin does.

### Consequences

- A password set by an admin is temporary in practice; nobody keeps working with one that someone else knows.
- Better Auth's `change-password` stays reachable directly; it changes the password without clearing the flag, so the user still goes through `/api/me/password`.
- A reset link by email replaces the admin's part when email exists; the flag stays useful then.

## Amendment (2026-12-21): the client's address behind proxies

The rate limits count the client by the address [ADR 0053](0053-trusted-proxies-and-the-clients-address.md) resolves: the socket's, or a trusted proxy's header (`server.trustedProxies`), with IPv6 grouped by its /64.

## Amendment (2026-12-21): Secure cookies from the base URL

The session cookies are `Secure` when `CMS_BASE_URL` is `https:`, not when `NODE_ENV` is `production` ([ADR 0054](0054-https-from-the-base-url-and-the-health-check.md)).
