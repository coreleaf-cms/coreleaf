# 0040. Network safety for plugins: webhooks, outgoing requests and public forms

- Status: Accepted
- Date: 2026-12-13
- Amended: 2026-12-13 (the owner's review of the details)

## Context

Plugins in phase 4 receive requests from outside (payment callbacks, form submissions) and send requests out (notifications, integrations). The usual failures are:

- callbacks that cannot verify their signature because the body was parsed first;
- replayed callbacks;
- unlimited bodies;
- form spam and floods;
- server-side request forgery (SSRF), where a URL a user controls makes the server call `localhost`, a private network or the cloud's metadata endpoint, directly or through a redirect or DNS.

## Decision

### Incoming webhooks (`webhooks:incoming`)

- Routes under `/api/plugins/<plugin>/webhooks/…`, outside the session and CSRF checks.
- The handler gets the **raw body** as bytes, to verify signatures, and the parsed body only if it asks for it.
- A **size limit** per route (a default, lowerable), and a **rate limit** per route and source.
- **Replay protection:** the core offers a check of a timestamp within a window and an id remembered for that window; a webhook declares where its signature, timestamp and id come from.

### Outgoing requests (`http:fetch` with hosts)

- A `fetch` given by the context, limited to the hosts the manifest declares.
- **SSRF protection:** private, loopback, link-local, unique-local and unspecified addresses, and cloud metadata endpoints (such as `169.254.169.254`) are refused:
  - for literal addresses;
  - after DNS resolution, with the connection pinned to the checked address;
  - on every redirect, each one checked again against the hosts and the addresses.
- A **timeout** on every request. **Retries** are not done inline: a plugin schedules them as jobs, with backoff (ADR 0041).

### Public forms (`forms:public`)

- A **rate limit per IP** on every public form route.
- An **antispam hook**, run before the handler. The default is a honeypot field the core adds to forms and checks. A captcha is a plugin that implements the hook.
- ~~CSRF tokens issued by the render (ADR 0038).~~ Replaced in step 3g: see the amendment below.

## Amendment (2026-12-14, phase 4 step 3f): outgoing requests and incoming webhooks

**Outgoing (`context.http.fetch`).**

- Only `http:` and `https:` URLs, without credentials in them, and only the hosts `http:fetch` lists (exact names: an IP literal or `localhost` never matches one).
- The host is resolved, and **every** address it gives is checked: one that is not public refuses the request, so a name cannot mix a public address with an internal one. The connection is **pinned** to the checked address (a `lookup` that answers it), so DNS cannot change between the check and the connection.
- Refused ranges, IPv4 and IPv6: unspecified, loopback, private, shared (100.64/10), link-local (cloud metadata), IETF and documentation ranges, benchmarking, multicast, reserved; IPv6 unique-local (`fc00::/7`, so `fd00:ec2::254`), link-local, site-local and discard. An IPv6 address carrying an IPv4 one (mapped, compatible, NAT64, 6to4) is judged by that IPv4.
- Each redirect (at most 5) is checked again, host and addresses. A 303, or a 301 or 302 after a `POST`, becomes a `GET` without its body; a redirect to another host drops `Authorization` and `Cookie`.
- A deadline for the whole request, redirects included (10 s, at most 30 s), and a **size limit on the answer** (5 MB, at most 20 MB), checked on its `Content-Length` and while it streams. The answer is a standard `Response`. No retry inline: a plugin queues a job (ADR 0041).

**Incoming (`definePlugin({ webhooks })`, `webhooks:incoming`).**

- Served at `POST /api/plugins/<package name>/webhooks/<path>`; a plugin's API routes cannot use `/webhooks`. A plugin with webhooks and without the permission is refused at activation.
- No session is needed, so the origin check (which applies to session requests) does not stop them.
- A **rate limit** per webhook and source address (60 a minute by default), a **body limit** (256 KB by default, at most 1 MB), the **raw body** as bytes, and its text and JSON on request.
- **Signatures:** the core gives `request.verifyHmac({ secret, signature, algorithm, encoding, payload })`, over the raw body by default, compared in constant time; a malformed signature is `false`.
- **Replay protection:** a webhook names its timestamp and id headers; the core refuses a missing or unreadable time (400), one outside the window (5 minutes by default, both ways, 400), and an id seen within it (409). The ids are kept in memory per webhook and purged once their window passed: an older request is refused by its time.
- The handler answers a 2xx or a 4xx (such as 401 for a bad signature), with an optional JSON body; a throw is a 500.
- The rate limits and the seen ids are **per process**, as noted below.

## Amendment (2026-12-14, phase 4 step 3g): public forms without a CSRF token

- **No CSRF token from the render.** A public page is cached and shared by every visitor, so a token in it would be one for all; and a token that expires breaks the forms of pages cached for long. An anonymous form has no session to forge, so CSRF does not apply to it.
- **The protection** of `POST /api/forms/<package name>/<form>` (the prefix of ADR 0038):
  - it comes from the site: its `Origin` is the site's, or the browser sends `Sec-Fetch-Site: same-origin`; with neither header, or another origin, it is refused (403);
  - a rate limit per form and address (5 a minute by default, per process);
  - a body limit (64 KB by default, at most 256 KB), urlencoded or JSON;
  - the **honeypot**: `HONEYPOT_FIELD`, which `HoneypotField` renders out of sight, out of the tab order and hidden from assistive technology; filled, the submission is answered as a success and dropped;
  - the **antispam hook**: `definePlugin({ antispam })` of every running plugin with `forms:public`, before the handler, 2 seconds at most; `true` drops the submission the same way, and a failure or timeout lets it through (logged), so a broken hook does not close the site's forms. A captcha is a plugin that implements it.
- A request with a **session** gets the usual origin check of `/api/*` as well, and the handler knows its user.
- The fields are checked by the form's Zod schema, issues located in the body. A request that asks for JSON (`Accept: application/json`) gets the handler's JSON body, or a 204. Any other, a plain HTML form, gets a 303 (post/redirect/get) to the handler's success path on the site, or back to the page it came from (its same-origin `Referer`, else the home page), so forms work without JavaScript. A success path off the site is refused as the plugin's error.

## Amendment (2026-12-20, phase 4 step 5d-1): forms whose fields are data, and the core's page for a refused form

- **Fields from data:** a form's `fields` may be a function of the submission and the plugin's context that returns the stored form's schema and its fields' labels, or `null`. The order does not change: the origin, the rate per address and the size are checked first, then the honeypot, so a refused request never reaches the plugin nor its database; then the function, run with the hooks' timeout through `Hooks.guard` (a throw answers 500 and counts toward the plugin's circuit breaker; a disabled plugin's function does not run); then the antispam and the handler. `null` answers the same 404 as an unknown form. Checking the form's id (a UUID before any lookup) and answering a deleted or turned-off form as missing is the plugin's (step 5d-2).
- **The core's bounds:** before the function, every value sent is at most 10 000 characters (`FORM_MAX_VALUE_LENGTH`); the schema returned is an object of at most 50 fields (`FORM_MAX_FIELDS`), else the answer is 500. A form's own maximum length may only be lower.
- **`no-store`** on every answer of a public form.
- **A plain HTML form refused** by its fields (400), its size (413) or its rate (429) gets the core's page instead of JSON: in the site's language (English and Spanish for now), with `noindex`, `no-store`, the public CSP and security headers, the site's stylesheets, no inline style nor script, and one file of the core that makes its link go back in history (which keeps what the visitor wrote), else to the form's page. It lists the problems with the fields' labels, escaped, and never repeats the values sent. A request that asks for JSON still gets JSON.

## Amendment (2026-12-20, phase 4 step 5d-2): a dropped submission answers as an accepted one

- **`accepted`:** a form whose fields are data gives, with its schema, the answer an accepted submission gets (its success page, or its message and a fragment). The core gives the same answer, status and headers included, to a submission the honeypot or the antispam drops, so a bot learns nothing from it. For such a form the honeypot is checked once the form is known, still after the checks of origin, rate and size. A form whose fields are a schema keeps answering a dropped submission as before.
- **`fragment`:** an answer may add an id to the address a plain form goes to (`/contact#cms-form-<id>-sent`): the page shows its success message with `:target`, without a script and without another copy of the page in the cache.
- **Counted:** the dropped submissions are counted in memory by plugin and form, honeypot and antispam apart, since the server started, and shown in Settings → System.
- **The honeypot without an inline style:** `HoneypotField` used a `style` attribute, which the public CSP (`style-src 'self'`) refuses, so the field would have shown to people. It now has the class `cms-honeypot` (`HONEYPOT_CLASS`), which the core's stylesheet of every public page (the tokens') puts off screen.

## Amendment (2026-12-20, phase 4 step 5d-4): the refusal's issues are read by the page

The forms plugin's island sends with `fetch` and `Accept: application/json` and reads the core's answers: a `400 validation` with `issues` (`path: ["body", <field>]`, `code`), a `413`, a `429`, and the accepted answer's `message` or `redirect`. That makes their shape a contract a plugin's browser code depends on, not only the admin's:

- **The issue's `path` and `code` are public:** the code is Zod's (`invalid_type`, `too_big`, `invalid_format`, `invalid_value`, `too_small`), the same the core's page for a plain form translates. The plugin says each one in the site's language; a code it does not know is "check this value", and an answer with no field of the form is one notice for the whole form.
- **A `redirect` is followed only to a path of the site** (`/` and not `//` or `/\`), checked again in the browser, though the core already refuses any other.
- **A form's rate limit counts by the socket's address**, never by a header the client sends; the end-to-end tests give each language its own site for that reason.

## Consequences

- Each point has its own test: raw body, size limit, rate limit and replay for webhooks; `localhost`, `169.254.169.254` and a redirect to a private address for SSRF; timeouts and retries; the forms' rate limit and honeypot.
- A plugin that needs a host it did not declare must ask for it in an update, which an admin approves (ADR 0034).
- **Risk for several processes or a cloud deployment:** the rate limits and the replay window are per process in phase 4, like the page cache (ADR 0028). With several processes, each counts on its own, so a limit is multiplied by their number and a replayed id can reach another process. A shared store, the same as the cache's, comes with several processes (phase 5).

## Amendment (2026-12-21): the client's address behind proxies

The rate limits count the client by the address [ADR 0053](0053-trusted-proxies-and-the-clients-address.md) resolves: the socket's, or a trusted proxy's header (`server.trustedProxies`), with IPv6 grouped by its /64.
