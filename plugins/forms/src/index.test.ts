import { verifyHmac } from "@coreleaf/core";
import type { PluginContext, PluginRow } from "@coreleaf/plugin-kit";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { BOM, cell, columnsOf, headerRow, neutralize } from "./csv.ts";
import {
  type FormDefinition,
  type FormDefinitionInput,
  FormDefinitionSchema,
  MAX_FIELDS,
  retireFields,
  submissionSchema,
} from "./definition.ts";
import { fakeContext } from "./fake-context.test-data.ts";
import plugin, { exportRows } from "./index.ts";
import { asJson, type StoredForm, uuidv7 } from "./store.ts";
import { stringsFor } from "./strings.ts";
import { FormView } from "./view.ts";
import { WEBHOOK_HEADERS } from "./webhook.ts";

const FORM = "0193b5c2-6f1a-7c3e-9a2b-1d4e5f607182";
const ENTRY = "0193b5c2-6f1a-7c3e-9a2b-1d4e5f607183";

const contact: FormDefinitionInput = {
  title: "Contact",
  fields: [
    { id: "name", type: "text", label: "Name", required: true, maxLength: 20 },
    { id: "email", type: "email", label: "Email", required: true, help: "We answer here" },
    { id: "topic", type: "select", label: "Topic", options: [{ value: "sales", label: "Sales" }] },
    { id: "news", type: "checkbox", label: "Send me news" },
    { id: "message", type: "textarea", label: "Message" },
  ],
  consent: { text: "I agree to the privacy policy" },
  successMessage: "Thanks, we will write back.",
};
const definition = FormDefinitionSchema.parse(contact);

function withForm(form: FormDefinition = definition, options = {}) {
  const fake = fakeContext(options);
  fake.rows.set("forms", [
    {
      id: FORM,
      title: form.title,
      definition: asJson(form),
      retired: [],
      version: 1,
      created_at: "2026-12-20T10:00:00.000Z",
      updated_at: "2026-12-20T10:00:00.000Z",
    },
  ]);
  return fake;
}

const [submit] = plugin.forms ?? [];
if (submit === undefined) throw new Error("The plugin has no form");
const fieldsOf = (context: PluginContext, fields: Record<string, unknown>) => {
  if (typeof submit.fields !== "function") throw new Error("Its fields are not data");
  return submit.fields({ fields, signal: new AbortController().signal }, context);
};

describe("a stored form's submissions", () => {
  const schema = submissionSchema(FORM, definition);

  it("take its fields as the admin defined them: trimmed, the empty ones left out", () => {
    expect(
      schema.parse({
        form: FORM,
        name: "  Ana ",
        email: "ana@example.com",
        topic: "",
        message: "",
        consent: "on",
      }),
    ).toEqual({ form: FORM, name: "Ana", email: "ana@example.com", news: false, consent: true });
  });

  it("check the options against the stored ones, and store a checkbox as a boolean", () => {
    const base = { form: FORM, name: "Ana", email: "ana@example.com", consent: "on" };
    expect(schema.safeParse({ ...base, topic: "hacking" }).success).toBe(false);
    expect(schema.parse({ ...base, topic: "sales", news: "on" })).toMatchObject({
      topic: "sales",
      news: true,
    });
    expect(schema.parse({ ...base, news: true })["news"]).toBe(true);
    expect(schema.safeParse({ ...base, news: "maybe" }).success).toBe(false);
  });

  it("refuse a missing required field, the consent unchecked, another form's id and fields not defined", () => {
    const base = { form: FORM, name: "Ana", email: "ana@example.com", consent: "on" };
    const refused = (fields: Record<string, unknown>) =>
      schema.safeParse(fields).error?.issues.map((issue) => issue.path.join("."));
    expect(refused({ ...base, name: "  " })).toEqual(["name"]);
    expect(refused({ ...base, consent: undefined })).toEqual(["consent"]);
    expect(refused({ ...base, email: "nope" })).toEqual(["email"]);
    expect(refused({ ...base, name: "x".repeat(21) })).toEqual(["name"]);
    expect(refused({ ...base, form: ENTRY })).toEqual(["form"]);
    expect(refused({ ...base, admin: "yes" })).toEqual([""]);
  });
});

describe("a form's definition", () => {
  it("takes as its success page an entry's id, never a URL", () => {
    const refused = FormDefinitionSchema.safeParse({
      ...contact,
      successEntry: "https://evil.test/phish",
    });
    expect(refused.error?.issues.map((issue) => issue.path)).toEqual([["successEntry"]]);
    expect(FormDefinitionSchema.parse({ ...contact, successEntry: ENTRY }).successEntry).toBe(
      ENTRY,
    );
  });

  it("refuses a reserved field name, a name twice, and more fields than the core takes", () => {
    const field = { type: "text", label: "X" } as const;
    const paths = (fields: unknown[]) =>
      FormDefinitionSchema.safeParse({ ...contact, fields }).error?.issues.map((i) => i.path);
    expect(paths([{ ...field, id: "form" }])).toEqual([["fields", 0, "id"]]);
    expect(paths([{ ...field, id: "cms_website" }])).toEqual([["fields", 0, "id"]]);
    expect(
      paths([
        { ...field, id: "a" },
        { ...field, id: "a" },
      ]),
    ).toEqual([["fields", 1, "id"]]);
    expect(
      paths(Array.from({ length: MAX_FIELDS + 1 }, (_, i) => ({ ...field, id: `f${i}` }))),
    ).toEqual([["fields"]]);
    expect(paths([{ ...field, id: "a", maxLength: 10_001 }])).toEqual([["fields", 0, "maxLength"]]);
  });

  it("keeps the fields an edit removes, for the export's columns, until they come back", () => {
    const without = FormDefinitionSchema.parse({ ...contact, fields: contact.fields.slice(0, 2) });
    const retired = retireFields(definition, without, []);
    expect(retired.map((field) => field.id)).toEqual(["topic", "news", "message"]);
    expect(retireFields(without, definition, retired)).toEqual([]);
  });
});

describe("the CSV export", () => {
  it("neutralizes a cell a spreadsheet would run as a formula", () => {
    for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
      expect(neutralize(`${start}cmd|' /C calc'!A0`)).toBe(`'${start}cmd|' /C calc'!A0`);
    }
    expect(neutralize("Ana")).toBe("Ana");
    expect(cell('=HYPERLINK("http://evil.test")')).toBe(`"'=HYPERLINK(""http://evil.test"")"`);
    expect(cell(true)).toBe('"true"');
    expect(cell(undefined)).toBe('""');
  });

  it("has a column for every field the form has or had, the removed ones marked", () => {
    const without = FormDefinitionSchema.parse({ ...contact, fields: contact.fields.slice(0, 2) });
    const columns = columnsOf(without, retireFields(definition, without, []));
    expect(headerRow(columns)).toBe(
      '"Submission","Submitted at","Name","Email","Topic (removed)","Send me news (removed)","Message (removed)","Consent given at","Consent text"\r\n',
    );
  });

  it("streams 20 000 rows a batch at a time: what it holds does not grow with the rows", async () => {
    const fake = fakeContext({
      generatedCount: 20_000,
      generated: {
        submissions: (i) => ({
          id: `0193b5c2-6f1a-7c3e-9a2b-${String(i).padStart(12, "0")}`,
          form: FORM,
          at: "2026-12-20T10:00:00.000Z",
          data: { name: `=Row ${i}`, email: "a@b.co", news: i % 2 === 0 },
          fields: [],
          consent: null,
        }),
      },
    });
    const form: StoredForm = {
      id: FORM,
      definition,
      retired: [],
      version: 1,
      createdAt: "",
      updatedAt: "",
    };
    let lines = 0;
    let first = "";
    let last = "";
    let mostAhead = 0;
    for await (const chunk of exportRows(fake.context, form)) {
      if (first === "") first = chunk;
      lines += chunk.split("\r\n").length - 1;
      last = chunk;
      // Rows read but not yet given out: one batch at most, whatever the total.
      const read = (fake.selects.length - 1) * 500;
      mostAhead = Math.max(mostAhead, read - (lines - 1));
    }
    expect(first.startsWith(`${BOM}"Submission"`)).toBe(true);
    expect(lines).toBe(20_001);
    expect(mostAhead).toBeLessThanOrEqual(500);
    expect(fake.selects).toHaveLength(41);
    expect(last).toContain(`"'=Row 19999"`);
  });
});

describe("the public form", () => {
  it("reads only a form that exists and takes submissions, by a UUID", async () => {
    const fake = withForm();
    expect(await fieldsOf(fake.context, { form: "not-a-uuid" })).toBeNull();
    expect(await fieldsOf(fake.context, { form: ENTRY })).toBeNull();
    expect(await fieldsOf(fake.context, { form: FORM })).toMatchObject({
      labels: { name: "Name", consent: "I agree to the privacy policy" },
      accepted: {
        body: { message: "Thanks, we will write back." },
        fragment: `cms-form-${FORM}-sent`,
      },
    });
    const off = withForm({ ...definition, enabled: false });
    expect(await fieldsOf(off.context, { form: FORM })).toBeNull();
  });

  it("sends to its success page when it is a published entry, else shows its message", async () => {
    const published = withForm(
      { ...definition, successEntry: ENTRY },
      {
        entryPaths: { [ENTRY]: "/thanks" },
      },
    );
    expect((await fieldsOf(published.context, { form: FORM }))?.accepted).toEqual({
      body: { message: "Thanks, we will write back.", redirect: "/thanks" },
      redirect: "/thanks",
    });
    // A draft, a trashed entry or one of a plugin turned off: no path, the message.
    const gone = withForm({ ...definition, successEntry: ENTRY });
    expect((await fieldsOf(gone.context, { form: FORM }))?.accepted?.redirect).toBeUndefined();
  });

  it("keeps each submission with the consent's exact text and date and the fields it was sent with", async () => {
    const fake = withForm();
    const fields = submissionSchema(FORM, definition).parse({
      form: FORM,
      name: "Ana",
      email: "ana@example.com",
      consent: "on",
    });
    const answer = await submit.handler({ fields, user: null }, fake.context);
    expect(answer).toEqual({
      body: { message: "Thanks, we will write back." },
      fragment: `cms-form-${FORM}-sent`,
    });
    const [stored] = fake.rows.get("submissions") ?? [];
    expect(stored).toMatchObject({
      form: FORM,
      data: { name: "Ana", email: "ana@example.com", news: false },
      fields: [
        { id: "name", label: "Name", type: "text" },
        { id: "email", label: "Email", type: "email" },
        { id: "topic", label: "Topic", type: "select" },
        { id: "news", label: "Send me news", type: "checkbox" },
        { id: "message", label: "Message", type: "textarea" },
      ],
      consent: { text: "I agree to the privacy policy", at: stored?.["at"] },
    });
    // No webhook address: nothing queued.
    expect(fake.enqueued).toEqual([]);

    fake.settings.set("webhookUrl", "https://hooks.example.org/forms");
    await submit.handler({ fields, user: null }, fake.context);
    const second = fake.rows.get("submissions")?.[1];
    expect(fake.enqueued).toEqual([
      { name: "webhook", payload: { submission: second?.["id"] }, key: second?.["id"] },
    ]);
  });
});

describe("the email of a submission (ADR 0059)", () => {
  const notifying = FormDefinitionSchema.parse({
    ...contact,
    notify: ["owner@example.com", "sales@example.com"],
    replyTo: "email",
  });
  const sent = (values: Record<string, unknown>) =>
    submissionSchema(FORM, notifying).parse({ form: FORM, consent: "on", ...values });

  it("goes to the form's addresses, with a fixed subject and the fields as plain text", async () => {
    const fake = withForm(notifying);
    const fields = sent({
      name: "Ana",
      email: "ana@example.com",
      topic: "sales",
      news: "on",
      message: "Hello\nthere",
    });
    await submit.handler({ fields, user: null }, fake.context);
    expect(fake.mailed).toEqual([
      {
        message: {
          to: ["owner@example.com", "sales@example.com"],
          subject: "New submission: Contact",
          text:
            "Name:\nAna\n\nEmail:\nana@example.com\n\nTopic:\nSales\n\nSend me news:\nYes\n\n" +
            "Message:\nHello\nthere\n\nI agree to the privacy policy\nAccepted\n",
          replyTo: "ana@example.com",
        },
        keepUntil: undefined,
      },
    ]);
  });

  it("puts nothing the visitor sent in its subject nor its recipients", async () => {
    const fake = withForm(notifying);
    await submit.handler(
      {
        fields: sent({
          name: "Ana\r\nBcc: x@x.org",
          email: "ana@example.com",
          message: "To: victim@example.org\r\nSubject: spam",
        }),
        user: null,
      },
      fake.context,
    );
    const [mail] = fake.mailed;
    expect(mail?.message.subject).toBe("New submission: Contact");
    expect(mail?.message.to).toEqual(["owner@example.com", "sales@example.com"]);
  });

  it("leaves out the Reply-To when the visitor's address is not one", async () => {
    const fake = withForm(notifying);
    const fields = {
      ...sent({ name: "Ana", email: "ana@example.com" }),
      email: "ana@example.com\r\nBcc: x@example.org",
    };
    await submit.handler({ fields, user: null }, fake.context);
    expect(fake.mailed[0]?.message).not.toHaveProperty("replyTo");
  });

  it("sends nothing without addresses", async () => {
    const fake = withForm();
    await submit.handler(
      { fields: sent({ name: "Ana", email: "ana@example.com" }), user: null },
      fake.context,
    );
    expect(fake.mailed).toEqual([]);
  });

  it("waits no longer than the submissions' retention", async () => {
    const fake = withForm(notifying);
    fake.settings.set("retentionDays", 3);
    const before = Date.now();
    await submit.handler(
      { fields: sent({ name: "Ana", email: "ana@example.com" }), user: null },
      fake.context,
    );
    const until = fake.mailed[0]?.keepUntil?.getTime() ?? 0;
    expect(until - before).toBeGreaterThanOrEqual(3 * 24 * 60 * 60 * 1000);
    expect(until - Date.now()).toBeLessThanOrEqual(3 * 24 * 60 * 60 * 1000);
  });

  it("stores the submission and answers as usual when its email cannot be sent", async () => {
    const fake = withForm(notifying, { mailFails: true });
    const answer = await submit.handler(
      { fields: sent({ name: "Ana", email: "ana@example.com" }), user: null },
      fake.context,
    );
    expect(answer).toEqual({
      body: { message: "Thanks, we will write back." },
      fragment: `cms-form-${FORM}-sent`,
    });
    expect(fake.rows.get("submissions")).toHaveLength(1);
    expect(fake.logs).toEqual([
      "A submission was stored, but its email was not sent: No mail transport is configured",
    ]);
  });

  it("takes at most 10 addresses, each once, and a reply-to that is one of its email fields", () => {
    const many = Array.from({ length: 11 }, (_, i) => `a${i}@example.com`);
    expect(FormDefinitionSchema.safeParse({ ...contact, notify: many }).success).toBe(false);
    expect(
      FormDefinitionSchema.safeParse({ ...contact, notify: ["a@example.com", "A@example.com"] })
        .success,
    ).toBe(false);
    expect(FormDefinitionSchema.safeParse({ ...contact, notify: ["not an address"] }).success).toBe(
      false,
    );
    expect(FormDefinitionSchema.safeParse({ ...contact, replyTo: "name" }).success).toBe(false);
    expect(FormDefinitionSchema.safeParse({ ...contact, replyTo: "nope" }).success).toBe(false);
    expect(FormDefinitionSchema.safeParse({ ...contact, replyTo: "email" }).success).toBe(true);
  });
});

describe("the webhook", () => {
  const run = (context: PluginContext, payload: unknown) => {
    const job = plugin.jobs?.["webhook"];
    if (job === undefined) throw new Error("No webhook job");
    return job.run(payload, context, new AbortController().signal);
  };
  const submission = (id: string): PluginRow => ({
    id,
    form: FORM,
    at: "2026-12-20T10:00:00.000Z",
    data: { name: "Ana", news: true },
    fields: [
      { id: "name", label: "Name", type: "text" },
      { id: "news", label: "Send me news", type: "checkbox" },
    ],
    consent: { text: "I agree", at: "2026-12-20T10:00:00.000Z" },
  });

  it("signs each delivery as an incoming webhook checks it, its id the same on every retry", async () => {
    const fake = withForm();
    const id = uuidv7();
    fake.rows.set("submissions", [submission(id)]);
    fake.settings.set("webhookUrl", "https://hooks.example.org/forms");
    fake.secrets.set("webhookSecret", "s3cret");
    await run(fake.context, { submission: id });
    await run(fake.context, { submission: id });
    expect(fake.fetched).toHaveLength(2);
    for (const { url, init } of fake.fetched) {
      const headers = init.headers ?? {};
      expect(url).toBe("https://hooks.example.org/forms");
      expect(headers[WEBHOOK_HEADERS.delivery]).toBe(id);
      const timestamp = headers[WEBHOOK_HEADERS.timestamp] ?? "";
      const signed = (headers[WEBHOOK_HEADERS.signature] ?? "").replace(/^sha256=/, "");
      const body = String(init.body);
      expect(
        verifyHmac({ secret: "s3cret", signature: signed, payload: `${timestamp}.${body}` }),
      ).toBe(true);
      expect(
        verifyHmac({ secret: "other", signature: signed, payload: `${timestamp}.${body}` }),
      ).toBe(false);
      expect(JSON.parse(body)).toEqual({
        id,
        form: { id: FORM, title: "Contact" },
        submittedAt: "2026-12-20T10:00:00.000Z",
        fields: [
          { id: "name", label: "Name", type: "text", value: "Ana" },
          { id: "news", label: "Send me news", type: "checkbox", value: true },
        ],
        consent: { text: "I agree", at: "2026-12-20T10:00:00.000Z" },
      });
    }
  });

  it("sends nothing without an address or a submission, and retries an answer that is not 2xx", async () => {
    const fake = withForm(definition, { answer: () => new Response(null, { status: 500 }) });
    const id = uuidv7();
    fake.rows.set("submissions", [submission(id)]);
    fake.secrets.set("webhookSecret", "s3cret");
    await run(fake.context, { submission: id });
    expect(fake.fetched).toEqual([]);
    fake.settings.set("webhookUrl", "https://hooks.example.org/forms");
    await run(fake.context, { submission: uuidv7() });
    expect(fake.fetched).toEqual([]);
    await expect(run(fake.context, { submission: id })).rejects.toThrow("The webhook answered 500");
  });

  it("gets its secret when the plugin is activated, once, and does not stop it without one", async () => {
    const fake = fakeContext();
    await plugin.activate?.(fake.context);
    const made = fake.secrets.get("webhookSecret");
    expect(made).toMatch(/^[0-9a-f]{64}$/);
    await plugin.activate?.(fake.context);
    expect(fake.secrets.get("webhookSecret")).toBe(made);

    const keyless = fakeContext();
    keyless.context.settings.setSecret = async () => {
      throw new Error("The site has no encryption key");
    };
    await plugin.activate?.(keyless.context);
    expect(keyless.logs).toEqual(["No webhook secret was made: The site has no encryption key"]);
  });
});

describe("the retention", () => {
  it("deletes the submissions older than the days set, and nothing when none is set", async () => {
    const job = plugin.jobs?.["retention"];
    if (job === undefined) throw new Error("No retention job");
    expect(job.every).toBe(24 * 60 * 60 * 1000);
    const fake = withForm();
    const day = 24 * 60 * 60 * 1000;
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString();
    fake.rows.set("submissions", [
      { id: uuidv7(), form: FORM, at: at(40) },
      { id: uuidv7(), form: FORM, at: at(10) },
    ]);
    await job.run(undefined, fake.context);
    expect(fake.rows.get("submissions")).toHaveLength(2);
    fake.settings.set("retentionDays", 30);
    await job.run(undefined, fake.context);
    // The one of 10 days ago stays.
    expect(fake.rows.get("submissions")).toHaveLength(1);
    expect(String(fake.rows.get("submissions")?.[0]?.["at"]) > at(11)).toBe(true);
  });
});

describe("the form's block", () => {
  it("shows its fields with their labels and help, the browser's checks and the honeypot, with no inline style", () => {
    const html = renderToString(
      FormView({
        id: FORM,
        definition: {
          ...definition,
          title: "<b>x</b>",
          fields: [
            {
              id: "name",
              type: "text",
              label: "Your <b>name</b>",
              required: true,
              maxLength: 20,
              help: "As you like",
            },
          ],
        },
        strings: stringsFor("es-MX"),
      }) as never,
    );
    expect(html).toContain(`action="/api/forms/@coreleaf/plugin-forms/submit"`);
    expect(html).toContain(`<input type="hidden" name="form" value="${FORM}"/>`);
    expect(html).toContain("Your &lt;b>name&lt;/b>");
    expect(html).toContain(`aria-describedby="cms-form-${FORM}-name-help"`);
    expect(html).toContain('type="text" maxlength="20"');
    expect(html).toContain(' name="name" required ');
    expect(html).toContain('class="cms-honeypot"');
    expect(html).toContain(">Enviar</button>");
    expect(html).toContain("(obligatorio)");
    expect(html).not.toContain("style=");
  });
});
