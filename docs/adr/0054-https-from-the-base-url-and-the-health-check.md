# 0054. HTTPS from the base URL, and the health check

- Status: Accepted
- Date: 2026-12-21
- Amends: [0014](0014-authentication-with-better-auth.md), [0017](0017-http-api.md)

## Context

Session cookies were `Secure` when `NODE_ENV` was `production`. That is the wrong question: behind a proxy or a tunnel, Node receives plain HTTP while visitors use HTTPS, and a production site may still be served over HTTP while it is being set up. The site never asked browsers to stay on HTTPS (HSTS). And `GET /api/health` answered `ok` without looking at anything, so a monitor learned only that the process was alive.

## Decision

- **The base URL decides.** When `CMS_BASE_URL` is `https:`, the session cookies are `Secure` and every response carries `Strict-Transport-Security`; with `http:` neither. The request's own scheme is never read.
- **HSTS for a year, alone:** `max-age=31536000`, without `includeSubDomains` nor `preload`, which would bind other hosts of the domain the site does not control. Never on `localhost`, `127.0.0.1`, `[::1]` nor `*.localhost`, where a browser would keep it for every local project; their cookies stay `Secure` over HTTPS.
- **The health check asks the database:** `GET /api/health` runs `SELECT 1` with a two-second timeout (`pingDatabase` in `@coreleaf/db`, which answers true or false, never an error). It answers 200 `{ "status": "ok" }`, or 503 with the error code `unavailable`, a new code of the API. Its body says nothing else: no version, no site data, no reason beyond "the database does not answer".

## Consequences

- A site that relied on `NODE_ENV=production` for `Secure` cookies while its base URL says `http:` loses them; the base URL was already required in production, and the guide says to set it to the `https:` address visitors use.
- Once a browser has seen HSTS, the site cannot go back to HTTP for a year on that host.
- A monitor or an orchestrator can restart the process when the database stops answering. SQLite's ping waits behind the work on its queue, so a long write can make it time out: that is reported as unavailable, which it was.
