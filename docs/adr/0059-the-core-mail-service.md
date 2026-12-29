# 0059. The core's mail service

- Status: Accepted
- Date: 2026-12-22
- Amends: [0034](0034-plugin-permissions-and-scoped-context.md), [0041](0041-scheduled-jobs.md)

## Context

A contact form is the most common thing a small site needs, and its owner expects an email for every submission. A plugin could send mail by itself through `http:fetch` to a provider's API, but then each plugin would bring its own credentials and its own idea of what a safe message is. A form that mails what a visitor types is also the classic spam relay: whoever controls a recipient or a header of the message can send anything to anyone from the site's address.

## Decision

### One service in the core, one transport

- **`mail` in `cms.config.ts`** says how the site sends mail: one SMTP server (`host`, `port`, `secure`), its credentials as `{ "$env": NAME }` references, never values, and the sender (`from.address`, an optional `from.name`, the site's name otherwise). It is read at boot and read-only in the admin. Without it, nothing is sent.
- **The core defines the transport's interface** (`MailTransport`: one message in, accepted or not); the server implements it with nodemailer, and tests with an array.
- **nodemailer is pinned to an exact version**, used only by the server, with one copy in the lockfile. Only its mailer and its SMTP transport are imported, never its index, which loads every transport it has. Its options are fixed, from a closed list of keys:
  - TLS always: from the start with `secure: true` (port 465), or by STARTTLS, which is required (`requireTLS`): a server that cannot upgrade the connection is refused, and the credentials are never sent in plain text.
  - Certificates are always verified (`rejectUnauthorized: true`, TLS 1.2 at least). Neither is configurable.
  - No proxy, no connection URL, no well-known service names.
  - File and URL access are off (`disableFileAccess`, `disableUrlAccess`), for the mailer and for each message, though the CMS sends neither attachments nor HTML.
  - Each stage of a delivery has a timeout, within the job's minute.

### What a plugin sends

- **`context.mail.send({ to, subject, text, replyTo? })`** needs the permission `mail:send`.
- **The message is validated against a closed schema:** 1 to 10 bare addresses (never a display name, a group or a list), a subject of one line, a plain text body, and at most one `replyTo` address. Any other key is refused: no `from`, no `cc` or `bcc`, no headers, no HTML, no attachments. CR, LF and every control character are refused in the subject and the addresses, not stripped.
- **The core builds what the transport receives** (`MailEnvelope`) from those keys and the configured sender: nothing a plugin wrote reaches the mailer as an object.
- **Recipients are the plugin's responsibility**, and must come from what an admin set, never from a visitor: a visitor's address may only go in `replyTo`, and no visitor data goes in the subject. The core cannot know where an address came from, so it limits the damage of a careless plugin:
  - **each plugin may send `mail.maxPerHour` messages an hour** (100 by default), counted in the process; over it, `send` is refused and System says which plugin reached its limit, until an hour later;
  - the permission says it plainly: "Send email from your site's address to any address".

### Delivery through a job

- **`send` validates, counts and queues:** it never waits for the transport. A message is a job of the core (`cms:mail`), owned by the plugin that queued it, retried with backoff (5 attempts); after the last one it is dead in System, with its error and "Retry". System shows the plugin and that it is an email, never the recipients nor the body.
- **Names that start with `cms:` are the core's** (amendment to ADR 0041): a plugin can neither queue one (`context.jobs.enqueue` refuses it) nor run one; the runner gives them to the core's handler, whatever a plugin's module declares.
- **A queued message holds personal data**, so it does not outlive its purpose: a delivered message's job is deleted; every message has an expiry, at most 7 days after it was queued, or earlier when the plugin says so (`keepUntil`, a form's retention of its submissions). A message past its expiry is never delivered, and an hourly purge deletes it, dead or waiting.
- **Without a transport, `send` is refused** with a conflict, and System says that a plugin sends mail but the site has none configured.

### The admin's test message

`MailService.sendNow` delivers a message at once, without the queue, through the same envelope: the admin's "Send a test email" uses it, to the address of the admin who asks, and nobody else.

### Settings › Email

- `GET /api/mail/status` (`settings:manage`) gives the transport of `cms.config.ts` read-only: host, port, TLS mode, the sender, the hourly limit, and the names of the credentials' environment variables with whether both are set, never their values (a provider's user may be a token). It also counts the messages waiting and those that ran out of attempts.
- `POST /api/mail/test` (`settings:manage`) sends the test message now to the signed-in admin's own address, which comes from the account, never from the request; 5 an hour per admin, refused with `429` and `Retry-After` past that. What the server answers when it refuses the message is shown as is.
- The screen lives in Settings' System group. Its routes and texts load with it, not with the admin's boot.

### The forms plugin

- Each form lists up to 10 addresses to notify (`notify`), written by whoever has `forms:manage`, and may name one of its email fields as the reply-to (`replyTo`). The visitor's address goes in `Reply-To` only when it is a valid address; nothing else they send goes in a header.
- The subject is fixed, "New submission: <form title>", and the body lists each field's label and value in the form's order, then the consent, as plain text. Submissions dropped by the honeypot or the antispam send nothing.
- A submission never fails because of its email: without a transport, over the limit, or on any error, it is stored, the core's notice says so in System, and the plugin logs it. A form's pending email waits no longer than its retention of submissions (`keepUntil`).

## Consequences

- A site sends mail with one block of configuration and two environment variables; every plugin uses the same transport, under the same rules.
- A plugin that mails a visitor's text can still send unwanted mail to the addresses its admin chose, but it cannot pick the recipients from a request, spoof the sender, add a header or send HTML, and it stops at its hourly limit.
- The hourly limit is per process: a site that runs several processes multiplies it. The CMS runs one process today (ADR 0041).
- A message's data stays in the database while it waits: at most 7 days, and less when the plugin's retention is shorter.
- nodemailer handles credentials and talks to servers outside the site: its updates get the same review as the other audited dependencies, and a new major version waits for its own.
- Password recovery and other mail of the core (future work) use the same service.
