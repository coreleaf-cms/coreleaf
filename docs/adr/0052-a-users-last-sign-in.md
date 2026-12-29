# 0052. A user's last sign-in

- Status: Accepted
- Date: 2026-12-21
- Amends: [0014](0014-authentication-with-better-auth.md)

## Context

The admin's redesigned users list has a "Last sign-in" column, and a user's panel an "Account info" card with it. The API had no such value. The sessions are not a source: they are deleted when they expire, when the user signs out, and when an admin changes a password or a role, so the date would vanish with them (the owner, 2026-12-21).

## Decision

- **A column of the user,** `cms_users.last_sign_in_at`, a nullable timestamp, added by a migration on SQLite and on Postgres (`20261221184704_last_sign_in`). `null` until the first sign-in; existing users start at `null`.
- **Set by the server on each successful sign-in,** in Better Auth's `after` hook of `/sign-in/email`, only when the sign-in made a session (`ctx.context.newSession`). A wrong password, a refused or rate-limited attempt sets nothing. The installer signs the first admin in through the same endpoint, so it counts. Better Auth does not know the field: it neither reads nor writes it.
- **It does not change the account:** `updated_at` stays as it was.
- **Who reads it:** `lastSignInAt` is in `UserResponse`, which only the `users:manage` routes answer. `/api/me`, the authors' public profiles and the public site never show it.

## Consequences

- One `UPDATE` per sign-in.
- A session refreshed or extended is not a sign-in: the date is the last time the user typed their password, which is what the column means.
- Other ways of signing in (passkeys, SSO, phase 5 or later) must record it too: their hooks call `recordSignIn` the same way.
