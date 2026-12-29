import {
  type BlockLoadContext,
  defineIsland,
  definePlugin,
  download,
  EMPTY,
  json,
  type PluginContext,
  type PluginFormAnswer,
  pluginForm,
  pluginRoute,
  routeError,
} from "@coreleaf/plugin-kit";
import type { ComponentChild } from "preact";
import { z } from "zod";
import { BOM, columnsOf, headerRow, submissionRow } from "./csv.ts";
import {
  CONSENT_FIELD,
  type FormDefinition,
  FormDefinitionSchema,
  FormIdSchema,
  fieldLabels,
  RetiredFieldSchema,
  retireFields,
  submissionSchema,
} from "./definition.ts";
import { APPEARANCE_FIELD, FORM_ISLAND } from "./names.ts";
import { notificationOf } from "./notify.ts";
import {
  asJson,
  listForms,
  readForm,
  type StoredForm,
  type Submission,
  SubmissionSchema,
  submissionOf,
  uuidv7,
} from "./store.ts";
import { type FormStrings, stringsFor } from "./strings.ts";
import { FormView, type FormViewProps, sentId } from "./view.ts";
import { newSecret, signedDelivery, type WebhookPayload } from "./webhook.ts";

/**
 * The bundled `forms` plugin (phase 4 step 5d): forms whose fields are data
 * in its tables, defined on its admin page; a block that shows one; one
 * public form that checks each submission against the stored definition
 * (ADR 0040); submissions kept as personal data (`forms:submissions`, a
 * retention, deletions after a dry run, a CSV export); and an optional
 * webhook, signed, to an address of its settings.
 */

/** A form as the admin reads it. */
const FormResponseSchema = z.strictObject({
  id: z.string(),
  version: z.int(),
  definition: FormDefinitionSchema,
  retired: z.array(RetiredFieldSchema),
  submissions: z.int().min(0),
  /** The success page's public path now, or null when it is not set or not published. */
  successPath: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const IdParams = z.strictObject({ id: FormIdSchema });
const SubmissionParams = z.strictObject({ id: FormIdSchema, submission: z.uuid() });
const Confirm = z.strictObject({ confirm: z.enum(["true", "false"]).optional() });

/** A deletion's dry run, then the deletion once confirmed. */
const DeletionSchema = z.strictObject({
  status: z.enum(["needsConfirmation", "deleted"]),
  submissions: z.int().min(0),
});

/** Submissions a page of the list holds at most, and a batch of the export. */
const PAGE = 100;
const EXPORT_BATCH = 500;

const countOf = (context: PluginContext, form: string) =>
  context.tables.count("submissions", { form });

async function formResponse(context: PluginContext, form: StoredForm) {
  return {
    id: form.id,
    version: form.version,
    definition: form.definition,
    retired: [...form.retired],
    submissions: await countOf(context, form.id),
    successPath:
      form.definition.successEntry === null
        ? null
        : await context.links.entryPath(form.definition.successEntry),
    createdAt: form.createdAt,
    updatedAt: form.updatedAt,
  };
}

async function existing(context: PluginContext, id: string): Promise<StoredForm> {
  return (await readForm(context, id)) ?? routeError(404, `No form ${id}`);
}

/**
 * What a form's accepted submission is answered: its success page, when it
 * is a published entry of the site, else its message, which a plain form
 * comes back to by its fragment. A dropped one gets the same (ADR 0040).
 */
async function acceptedOf(
  context: PluginContext,
  form: StoredForm,
  sent: Readonly<Record<string, unknown>>,
): Promise<PluginFormAnswer> {
  const { successEntry, successMessage } = form.definition;
  const path = successEntry === null ? null : await context.links.entryPath(successEntry);
  // The showing that sent it: a plain form comes back to its own message.
  const raw = sent[APPEARANCE_FIELD];
  const appearance = typeof raw === "string" && /^[1-9][0-9]{0,2}$/.test(raw) ? Number(raw) : 1;
  return path === null
    ? { body: { message: successMessage }, fragment: sentId(form.id, appearance) }
    : { body: { message: successMessage, redirect: path }, redirect: path };
}

// #region notify
/**
 * Emails a submission to the form's addresses (ADR 0059). A submission never
 * fails because of its email: without a transport, over the hour's limit or
 * on any error, it is stored, the core says so in System, and the log here.
 * The message waits no longer than the submissions' retention.
 */
async function notify(
  context: PluginContext,
  definition: FormDefinition,
  values: Readonly<Record<string, unknown>>,
): Promise<void> {
  const message = notificationOf(definition, values, values[CONSENT_FIELD] === true);
  if (message === null) return;
  const days = context.settings.get("retentionDays");
  const keepUntil =
    typeof days === "number" && Number.isInteger(days) && days >= 1
      ? new Date(Date.now() + days * DAY)
      : undefined;
  try {
    await context.mail.send(message, keepUntil === undefined ? {} : { keepUntil });
  } catch (error) {
    context.logger.warn(
      `A submission was stored, but its email was not sent: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
// #endregion notify

/** The page cache's tag of the pages that show a form. */
const formTag = (id: string) => `form:${id}`;

/** The webhook's address, when one is set. */
function webhookUrl(context: PluginContext): string | null {
  const value = context.settings.get("webhookUrl");
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The export's rows, read in batches as the client takes them. */
export async function* exportRows(
  context: PluginContext,
  form: StoredForm,
): AsyncGenerator<string> {
  const columns = columnsOf(form.definition, form.retired);
  yield BOM + headerRow(columns);
  let after: string | undefined;
  for (;;) {
    const rows = await context.tables.select(
      "submissions",
      { form: form.id },
      {
        order: { columns: ["id"] },
        limit: EXPORT_BATCH,
        ...(after !== undefined && { after: { id: after } }),
      },
    );
    let batch = "";
    for (const row of rows) {
      const submission = submissionOf(row);
      if (submission !== null) batch += submissionRow(submission, columns);
    }
    if (batch !== "") yield batch;
    if (rows.length < EXPORT_BATCH) return;
    after = String(rows.at(-1)?.["id"]);
  }
}

/** The payload of a submission's webhook. */
export function payloadOf(submission: Submission, title: string): WebhookPayload {
  return {
    id: submission.id,
    form: { id: submission.form, title },
    submittedAt: submission.at,
    fields: submission.fields.map((field) => ({
      ...field,
      value: submission.data[field.id] ?? null,
    })),
    consent: submission.consent,
  };
}

/** What the block's load reads: the form, and the site's language for its own words. */
interface FormData {
  readonly id: string;
  readonly definition: FormDefinition;
  readonly locale: string;
}

const FormStringsSchema = z.object({
  send: z.string(),
  sending: z.string(),
  choose: z.string(),
  required: z.string(),
  missing: z.string(),
  tooLong: z.string(),
  email: z.string(),
  option: z.string(),
  check: z.string(),
  consent: z.string(),
  invalid: z.string(),
  fix: z.string(),
  failed: z.string(),
  tooMany: z.string(),
  tooLarge: z.string(),
  gone: z.string(),
}) satisfies z.ZodType<FormStrings>;

/**
 * The form, enhanced in the browser (ADR 0029): sent with fetch, what the
 * server refuses shown by each field. Loaded when it comes near the screen;
 * a submission before that is a plain one, which works the same.
 */
const FormIsland = defineIsland({
  name: FORM_ISLAND,
  props: z.object({
    id: FormIdSchema,
    definition: FormDefinitionSchema,
    strings: FormStringsSchema,
    appearance: z.number().int().min(1).max(999).optional(),
  }) satisfies z.ZodType<FormViewProps>,
  component: FormView,
  load: "visible",
});

const isFormData = (data: unknown): data is FormData =>
  typeof data === "object" && data !== null && "definition" in data && "locale" in data;

const DAY = 24 * 60 * 60 * 1000;

export default definePlugin({
  // #region generated-secret
  /**
   * The webhook's secret is made whenever there is none (`"generated": true`,
   * ADR 0060): on the first activation, and after a restore without the key.
   * A site without an encryption key has none.
   */
  async activate(context) {
    const status = await context.settings.secretStatus("webhookSecret");
    if (status.source !== null) return;
    try {
      await context.settings.setSecret("webhookSecret", newSecret());
    } catch (error) {
      context.logger.warn(
        `No webhook secret was made: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  },
  // #endregion generated-secret

  blocks: {
    form: {
      async load(attrs, ctx: BlockLoadContext): Promise<FormData | null> {
        const id = FormIdSchema.safeParse(attrs["form"]);
        if (!id.success) return null;
        ctx.tag(formTag(id.data));
        const form = await readForm(ctx.context, id.data);
        if (form === null || !form.definition.enabled) return null;
        return { id: form.id, definition: form.definition, locale: ctx.site.locale };
      },
      // A form deleted or turned off shows nothing: neutral, never another form.
      render: ({ data, appearance }): ComponentChild =>
        isFormData(data)
          ? FormIsland({
              id: data.id,
              definition: data.definition,
              strings: stringsFor(data.locale),
              ...(appearance !== undefined && appearance > 1 && { appearance }),
            })
          : null,
      fallback: () => null,
    },
  },

  forms: [
    pluginForm({
      name: "submit",
      summary: "A submission of one of the site's forms",
      // The stored form's schema: checked against what the admin defined, never against what was sent.
      async fields({ fields }, context) {
        const form = await readForm(context, fields["form"]);
        if (form === null || !form.definition.enabled) return null;
        return {
          schema: submissionSchema(form.id, form.definition),
          labels: fieldLabels(form.definition),
          accepted: await acceptedOf(context, form, fields),
        };
      },
      async handler({ fields }, context) {
        const values = fields as Readonly<Record<string, unknown>>;
        const form = await readForm(context, values["form"]);
        if (form === null) return undefined;
        const { definition } = form;
        const at = new Date().toISOString();
        const id = uuidv7();
        await context.tables.insert("submissions", {
          id,
          form: form.id,
          at,
          data: Object.fromEntries(
            definition.fields.flatMap((field) => {
              const value = values[field.id];
              return value === undefined ? [] : [[field.id, value as string | boolean]];
            }),
          ),
          fields: definition.fields.map(({ id: field, label, type }) => ({
            id: field,
            label,
            type,
          })),
          consent:
            definition.consent === null || values[CONSENT_FIELD] !== true
              ? null
              : { text: definition.consent.text, at },
        });
        // Its id is the delivery's: the same on every retry.
        if (webhookUrl(context) !== null) {
          await context.jobs.enqueue("webhook", { submission: id }, { key: id });
        }
        await notify(context, definition, values);
        return acceptedOf(context, form, values);
      },
    }),
  ],

  routes: [
    pluginRoute({
      method: "GET",
      path: "/form-choices",
      summary: "The forms a block can show: their ids and titles, for whoever edits content",
      access: { capability: "content:edit" },
      response: json(
        z.strictObject({
          items: z.array(
            z.strictObject({ id: z.string(), title: z.string(), enabled: z.boolean() }),
          ),
        }),
      ),
      handler: async (_request, context) => ({
        items: (await listForms(context)).map((form) => ({
          id: form.id,
          title: form.definition.title,
          enabled: form.definition.enabled,
        })),
      }),
    }),
    pluginRoute({
      method: "GET",
      path: "/forms",
      summary: "The site's forms",
      access: { capability: "forms:manage" },
      response: json(z.strictObject({ items: z.array(FormResponseSchema) })),
      handler: async (_request, context) => ({
        items: await Promise.all(
          (await listForms(context)).map((form) => formResponse(context, form)),
        ),
      }),
    }),
    pluginRoute({
      method: "GET",
      path: "/forms/:id",
      summary: "A form",
      access: { capability: "forms:manage" },
      params: IdParams,
      response: json(FormResponseSchema),
      handler: async ({ params }, context) =>
        formResponse(context, await existing(context, params.id)),
    }),
    pluginRoute({
      method: "POST",
      path: "/forms",
      summary: "Creates a form",
      access: { capability: "forms:manage" },
      body: FormDefinitionSchema,
      response: json(FormResponseSchema, 201),
      async handler({ body }, context) {
        const now = new Date().toISOString();
        const id = uuidv7();
        await context.tables.insert("forms", {
          id,
          title: body.title,
          definition: asJson(body),
          retired: [],
          version: 1,
          created_at: now,
          updated_at: now,
        });
        return formResponse(context, await existing(context, id));
      },
    }),
    pluginRoute({
      method: "PUT",
      path: "/forms/:id",
      summary: "Changes a form: the version read, so two admins do not overwrite each other",
      access: { capability: "forms:manage" },
      params: IdParams,
      body: z.strictObject({ definition: FormDefinitionSchema, expectedVersion: z.int().min(1) }),
      response: json(FormResponseSchema),
      async handler({ params, body }, context) {
        const form = await existing(context, params.id);
        if (form.version !== body.expectedVersion) {
          routeError(409, `The form changed since it was read: it is at version ${form.version}`);
        }
        const changed = await context.tables.update(
          "forms",
          { id: form.id },
          {
            title: body.definition.title,
            definition: asJson(body.definition),
            retired: asJson(retireFields(form.definition, body.definition, form.retired)),
            version: form.version + 1,
            updated_at: new Date().toISOString(),
          },
        );
        if (changed === 0) routeError(404, `No form ${form.id}`);
        context.pages.invalidate(formTag(form.id));
        return formResponse(context, await existing(context, form.id));
      },
    }),
    pluginRoute({
      method: "DELETE",
      path: "/forms/:id",
      summary: "Deletes a form and its submissions: with submissions, after a dry run",
      access: { capability: "forms:manage" },
      params: IdParams,
      query: Confirm,
      response: json(DeletionSchema),
      async handler({ params, query }, context) {
        const form = await existing(context, params.id);
        const submissions = await countOf(context, form.id);
        if (submissions > 0 && query.confirm !== "true") {
          return { status: "needsConfirmation" as const, submissions };
        }
        // Its submissions go with it (the foreign key cascades).
        await context.tables.delete("forms", { id: form.id });
        context.pages.invalidate(formTag(form.id));
        return { status: "deleted" as const, submissions };
      },
    }),
    pluginRoute({
      method: "GET",
      path: "/forms/:id/submissions",
      summary: "A form's submissions, newest first",
      access: { capability: "forms:submissions" },
      params: IdParams,
      query: z.strictObject({ after: z.uuid().optional() }),
      response: json(
        z.strictObject({ items: z.array(SubmissionSchema), next: z.string().nullable() }),
      ),
      async handler({ params, query }, context) {
        const form = await existing(context, params.id);
        const rows = await context.tables.select(
          "submissions",
          { form: form.id },
          {
            order: { columns: ["id"], direction: "desc" },
            limit: PAGE + 1,
            ...(query.after !== undefined && { after: { id: query.after } }),
          },
        );
        const items = rows.slice(0, PAGE).flatMap((row) => submissionOf(row) ?? []);
        return { items, next: rows.length > PAGE ? (items.at(-1)?.id ?? null) : null };
      },
    }),
    pluginRoute({
      method: "GET",
      path: "/forms/:id/export",
      summary: "A form's submissions, as CSV",
      access: { capability: "forms:submissions" },
      params: IdParams,
      response: download("text/csv", "The form's submissions, oldest first"),
      async handler({ params }, context) {
        const form = await existing(context, params.id);
        return { name: form.definition.title, body: exportRows(context, form) };
      },
    }),
    pluginRoute({
      method: "DELETE",
      path: "/forms/:id/submissions/:submission",
      summary: "Deletes one submission",
      access: { capability: "forms:submissions" },
      params: SubmissionParams,
      response: EMPTY,
      async handler({ params }, context) {
        const [row] = await context.tables.select("submissions", { id: params.submission });
        if (row === undefined || row["form"] !== params.id) {
          routeError(404, `No submission ${params.submission} of the form ${params.id}`);
        }
        await context.tables.delete("submissions", { id: params.submission });
        return undefined;
      },
    }),
    pluginRoute({
      method: "DELETE",
      path: "/forms/:id/submissions",
      summary: "Deletes all of a form's submissions, after a dry run",
      access: { capability: "forms:submissions" },
      params: IdParams,
      query: Confirm,
      response: json(DeletionSchema),
      async handler({ params, query }, context) {
        const form = await existing(context, params.id);
        const submissions = await countOf(context, form.id);
        if (query.confirm !== "true") return { status: "needsConfirmation" as const, submissions };
        await context.tables.delete("submissions", { form: form.id });
        return { status: "deleted" as const, submissions };
      },
    }),
    pluginRoute({
      method: "GET",
      path: "/webhook-secret",
      summary: "The webhook's secret, to give the receiver",
      access: { capability: "forms:manage" },
      response: json(
        z.strictObject({
          secret: z.string().nullable(),
          source: z.enum(["env", "encrypted"]).nullable(),
        }),
      ),
      async handler(_request, context) {
        const status = await context.settings.secretStatus("webhookSecret");
        return {
          secret: status.available ? await context.settings.secret("webhookSecret") : null,
          source: status.source,
        };
      },
    }),
    pluginRoute({
      method: "POST",
      path: "/webhook-secret",
      summary: "Makes a new webhook secret: the receiver needs it, the old one stops working",
      access: { capability: "forms:manage" },
      body: z.strictObject({ confirm: z.literal(true) }),
      response: json(z.strictObject({ secret: z.string(), source: z.literal("encrypted") })),
      async handler(_request, context) {
        const status = await context.settings.secretStatus("webhookSecret");
        if (status.source === "env") {
          routeError(409, "The webhook secret comes from an environment variable: change it there");
        }
        const secret = newSecret();
        try {
          await context.settings.setSecret("webhookSecret", secret);
        } catch (error) {
          // No encryption key, or the secret is locked in cms.config.ts: the site's setup.
          routeError(409, error instanceof Error ? error.message : String(error));
        }
        return { secret, source: "encrypted" as const };
      },
    }),
  ],

  jobs: {
    /** A submission to the webhook: retried with backoff; its delivery id lets the receiver drop a repeat. */
    webhook: {
      maxAttempts: 5,
      async run(payload, context, signal) {
        const parsed = z.strictObject({ submission: z.uuid() }).safeParse(payload);
        if (!parsed.success) return;
        const url = webhookUrl(context);
        // Nothing to send to, or nothing left to send: deleted since.
        if (url === null) return;
        const [row] = await context.tables.select("submissions", { id: parsed.data.submission });
        const submission = row === undefined ? null : submissionOf(row);
        if (submission === null) return;
        const form = await readForm(context, submission.form);
        const delivery = await signedDelivery(
          payloadOf(submission, form?.definition.title ?? ""),
          await context.settings.secret("webhookSecret"),
          new Date(),
        );
        const answer = await context.http.fetch(url, {
          method: "POST",
          headers: delivery.headers,
          body: delivery.body,
          timeoutMs: 10_000,
          maxBytes: 64 * 1024,
          signal,
        });
        if (!answer.ok) throw new Error(`The webhook answered ${answer.status}`);
      },
    },
    /** Deletes the submissions older than the retention, when one is set. */
    retention: {
      every: DAY,
      async run(_payload, context) {
        const days = context.settings.get("retentionDays");
        if (typeof days !== "number" || !Number.isInteger(days) || days < 1) return;
        const before = new Date(Date.now() - days * DAY).toISOString();
        const deleted = await context.tables.delete("submissions", {}, { below: { at: before } });
        if (deleted > 0)
          context.logger.info(`${deleted} submissions older than ${days} days deleted`);
      },
    },
  },
});
