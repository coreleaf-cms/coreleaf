# 0055. Structured logs

- Status: Accepted
- Date: 2026-12-21

## Context

The server wrote to the console in loose lines: a log collector on a server cannot parse them, nothing recorded the requests, and nothing kept secrets or personal data out. A small machine also has little disk, so a log that records every image and stylesheet fills it.

## Decision

- **One logger, no dependency** (`apps/server/src/log/logger.ts`): one JSON object per line on stdout in production (`time`, `level`, `msg` and the event's fields), a readable line in development. `CMS_LOG_LEVEL` sets the least severe level written: `debug`, `info` (default), `warn` or `error`.
- **Redaction is mandatory and happens in the logger,** not at each call: the values of keys that name cookies, `Authorization`, passwords, secrets, tokens, API keys, sessions, signatures, private keys, bodies and payloads are replaced at any depth, `Bearer` and `Basic` credentials and `password=…`-like pairs are replaced inside text, and errors keep their name, message and stack, redacted the same way.
- **One line keeps a secret on purpose: the web installer's link** ([ADR 0024](0024-web-installer.md)), written by `installLink` at `warn`, whose text is not redacted (its fields would be). Its setup token is used once, expires in an hour and exists only while the site has no user, and the person installing the site reads it in this log. No other line may skip redaction.
- **One line per request:** method, path without its query string, status, duration in milliseconds and the client's address (as [ADR 0053](0053-trusted-proxies-and-the-clients-address.md) resolves it). Never the user agent, the query, headers nor the body. Its level follows the status: `info` below 400, `warn` for 4xx, `error` for 5xx.
- **The address is truncated by default,** since a whole address is personal data: IPv4 to its /24, IPv6 to its /48. `CMS_LOG_FULL_IP=1` keeps it whole, for debugging.
- **`/assets/` and `/media/` are logged only when they answer 400 or more:** a page asks for many of them, and their successes say nothing an operator needs.
- The access log comes with the structured logger the server starts with; a site embedding the server with its own logger, the CLI and the tests get none.

## Consequences

- Logs go to stdout: rotation and retention are the service manager's (journald, Docker), which the production guide configures.
- A secret logged under a key the pattern does not know, or inside free text in another shape, would get through: the tests pin the known shapes, and new fields are named so the pattern catches them.
- A truncated address still tells where trouble comes from, but not which visitor; matching a log line to one visitor needs `CMS_LOG_FULL_IP=1` while debugging.
