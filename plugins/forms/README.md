# @coreleaf/plugin-forms

Bundled plugin, on by default: forms whose fields you define on its admin page, their submissions kept on the site, a CSV export and an optional signed webhook.

- **Forms are data.** A form lives in the plugin's tables, never in the block or the browser. The block `forms/form` stores only the form's id. Every submission is checked against the stored definition, after the core's checks of origin, rate and size (ADR 0040). A form that is missing, deleted or turned off answers the same 404 as one that never existed, and its block shows nothing.
- **In the admin:** the Forms page (`forms:manage`) makes and edits forms and shows the webhook's secret; the Submissions page (`forms:submissions`) reads, exports and deletes them; the Form block's editor chooses a form. Its admin code is in `src/admin`, built with Vite into `dist/admin` (`pnpm build`), and imports only what the admin shares: React and `@coreleaf/admin-ui`.
- **On the site:** the Form block renders the form on the server, a plain one that works without JavaScript (a 303 back to its message; the core's page lists what it refused). Its island (`src/client`, built with `vite.client.config.ts` into `dist/client/form.js`) sends it with `fetch` instead, says what the server refused beside each field in the site's language, and shows the message in place.
- **Fields:** text, email, textarea, select and checkbox, each with a label, help, required and a maximum length (at most 10 000 characters, the core's bound). An optional consent box: each submission keeps the exact text accepted and when.
- **Success:** the id of an entry of the site, never a free URL (an open redirect). When it is sent, the entry's path is used if it is published, else the form's message shows (a plain form comes back to it with `#cms-form-<id>-sent`).
- **Spam:** the core's honeypot and the running plugins' antispam drop a submission with the same answer as an accepted one. Settings → System counts them.
- **Submissions are personal data.** Reading, exporting and deleting them needs `forms:submissions`; managing forms needs `forms:manage`. Both are held by admins only. They are in no public answer and no config export, and every answer about them is `no-store`. Deleting a form with submissions, or all of a form's submissions, asks for a confirmation that states how many. `retentionDays` deletes the older ones once a day; empty (the default), they stay until you delete them.
- **CSV:** UTF-8 with a BOM (for Excel), one column per field the form has or had (removed ones marked `(removed)`), and a leading `'` on any cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return, so a spreadsheet never runs it as a formula. It is streamed, so a large export does not sit in memory.

## The webhook

When `webhookUrl` is set (an `https:` address on a plain host), each submission is sent there as JSON by a job, retried with backoff when the answer is not 2xx. Empty, nothing is sent.

```json
{
  "id": "0193b5c2-…",
  "form": { "id": "0193b5c1-…", "title": "Contact" },
  "submittedAt": "2026-12-20T10:00:00.000Z",
  "fields": [{ "id": "name", "label": "Name", "type": "text", "value": "Ana" }],
  "consent": { "text": "I agree to the privacy policy", "at": "2026-12-20T10:00:00.000Z" }
}
```

Each request carries:

| Header            |                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `x-cms-delivery`  | The submission's id: the same on every retry. A job runs at least once, so the same delivery may come twice: drop the ids you have seen. |
| `x-cms-timestamp` | When the attempt was signed, in Unix seconds.                                                                                            |
| `x-cms-signature` | `sha256=` and the HMAC-SHA256, in hex, of `${timestamp}.${body}` with the webhook secret.                                                |

The secret is made when the plugin is activated and stored encrypted (it needs the site's encryption key). See it, copy it or make a new one on the Forms page; a new one makes the old one stop working. It can also come from the variable `FORMS_WEBHOOK_SECRET`.

To verify a delivery, in this order:

1. Read the body as raw text, before parsing it.
2. Refuse a timestamp more than five minutes from now.
3. Refuse a delivery id you have already seen.
4. Compute the HMAC-SHA256 of `${timestamp}.${body}` with the secret and compare it with the signature in constant time.

In Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, headers, body) {
  const timestamp = headers["x-cms-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest();
  const given = Buffer.from(headers["x-cms-signature"].replace(/^sha256=/, ""), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

A site of this CMS receives it with a plugin's incoming webhook (ADR 0040), which checks the timestamp and the delivery id before the handler runs:

```js
pluginWebhook({
  path: "forms",
  summary: "Submissions of the forms of another site",
  replay: { timestamp: "x-cms-timestamp", id: "x-cms-delivery" },
  handler: async (request, context) => {
    const timestamp = request.headers["x-cms-timestamp"];
    const signature = (request.headers["x-cms-signature"] ?? "").replace(/^sha256=/, "");
    const secret = await context.settings.secret("formsSecret");
    if (!request.verifyHmac({ secret, signature, payload: `${timestamp}.${request.text()}` })) {
      return { status: 401 };
    }
    // …
  },
});
```
