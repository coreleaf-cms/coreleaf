# 0024. Web installer

- Status: Accepted
- Date: 2026-12-05

## Context

Today the first admin is created from `CMS_ADMIN_EMAIL` and `CMS_ADMIN_PASSWORD` (ADR 0014). A non-technical user of a one-click install will not set environment variables, so the site needs a web installer, like WordPress's. A fresh install reachable on the internet has no admin yet, and whoever reaches the installer first could take the site.

## Decision

- When the site has no users, `/admin` shows the installer: site name, site language (stored as `defaultLocale` and `enabledLocales`, ADR 0012) and the first admin's name, email and password.
- The installer is protected by a setup token:
  - generated at boot when there are no users, and printed in the server log with the installer's URL;
  - kept only in memory, so a restart replaces it;
  - valid for one hour;
  - single-use: the first successful install consumes it;
  - refused once any admin exists, whatever the token.
- The token is compared in constant time, and failed attempts are rate-limited like sign-in.
- `CMS_ADMIN_EMAIL` and `CMS_ADMIN_PASSWORD` keep working for automated installs: when they create the first admin at boot, no token is generated.
- Installing also creates the encryption key file when there is no `CMS_ENCRYPTION_KEY` (ADR 0025).

## Consequences

- Taking over a fresh install requires reading its server log, which only its owner can.
- Hosts that do not show the log to the user need the environment variables, or a way to show the token; one-click images should print it in their setup screen.
- After install, the installer's routes return `404`.

## Amendment (2026-12-05): implementation details

Decided with the owner while implementing phase 2, task 3.

- **Routes:** `GET /api/install` (public) says what the installer asks and which answers `cms.config.ts` already gives (`siteName`, `locale`, each with `locked`). `POST /api/install` takes `{ token, siteName?, locale?, admin: { name, email, password } }`. Both answer `404` once the site has a user.
- **One request:** the install creates the key file when needed, the admin, and stores the site's name and language (`defaultLocale`, and `enabledLocales` with only that locale) as that admin, never as the system. The same request signs the admin in: its response is the new admin (`201`, like `GET /api/me`) with the session cookie, so there is no moment between creating the admin and its session. The admin then shows the dashboard with a welcome notice.
- **The link:** the log prints `<baseUrl>/admin/install#token=…`. The token goes in the fragment, which browsers never send, so it does not reach access logs.
- **The token:** generated with 32 random bytes; only its SHA-256 is kept, and digests are compared with `timingSafeEqual`. The request body is checked first, so a weak password does not use up the token. While one install runs, another one gets `409`; an install that fails before the admin exists frees the token again.
- **Attempts:** a wrong or expired token is `403` and counts as a failed attempt; five per client per minute, as sign-in, then `429` with `Retry-After`. The limiter is in memory, like Better Auth's (ADR 0014).
