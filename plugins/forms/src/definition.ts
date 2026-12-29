import { FORM_MAX_FIELDS, FORM_MAX_VALUE_LENGTH } from "@coreleaf/plugin-kit";
import { z } from "zod";

/** Names a field cannot take: the form's id, the consent box and the core's honeypot. */
export const RESERVED_FIELD_IDS: ReadonlySet<string> = new Set(["form", "consent", "cms_website"]);

/** A form holds at most this many fields: the core's bound less the form's id and the consent. */
export const MAX_FIELDS = FORM_MAX_FIELDS - 2;

const FieldIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lowercase letters, digits and _, such as full_name")
  .refine((id) => !RESERVED_FIELD_IDS.has(id), { message: "This name is reserved" });

const fieldBase = {
  id: FieldIdSchema,
  label: z.string().trim().min(1).max(200),
  help: z.string().trim().max(500).optional(),
  required: z.boolean().default(false),
};

/** A text's maximum length: the core's bound is the highest (ADR 0040). */
const maxLength = (fallback: number, highest = FORM_MAX_VALUE_LENGTH) =>
  z.int().min(1).max(highest).default(fallback);

const OptionSchema = z.strictObject({
  value: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(200),
});

/** The longest `email` value (RFC 5321). */
const MAX_EMAIL = 254;

export const FieldSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...fieldBase, type: z.literal("text"), maxLength: maxLength(200) }),
  z.strictObject({
    ...fieldBase,
    type: z.literal("email"),
    maxLength: maxLength(MAX_EMAIL, MAX_EMAIL),
  }),
  z.strictObject({ ...fieldBase, type: z.literal("textarea"), maxLength: maxLength(2000) }),
  z.strictObject({
    ...fieldBase,
    type: z.literal("select"),
    options: z
      .array(OptionSchema)
      .min(1)
      .max(50)
      .refine((options) => new Set(options.map((o) => o.value)).size === options.length, {
        message: "An option's value is listed twice",
      }),
  }),
  /** Required: it must be checked to send the form. */
  z.strictObject({ ...fieldBase, type: z.literal("checkbox") }),
]);

export type Field = z.output<typeof FieldSchema>;
export type FieldType = Field["type"];

/** A form as the admin defines it and the plugin stores it. */
/** The most addresses a form notifies. */
export const MAX_NOTIFY = 10;

export const FormDefinitionSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(200),
    fields: z
      .array(FieldSchema)
      .min(1)
      .max(MAX_FIELDS)
      .superRefine((fields, ctx) => {
        const seen = new Set<string>();
        fields.forEach((field, index) => {
          if (seen.has(field.id)) {
            ctx.addIssue({
              code: "custom",
              path: [index, "id"],
              message: "A field name is used twice",
            });
          }
          seen.add(field.id);
        });
      }),
    /** A box to check before sending, with the exact text accepted, which each submission keeps. */
    consent: z
      .strictObject({ text: z.string().trim().min(1).max(1000) })
      .nullable()
      .default(null),
    submitLabel: z.string().trim().min(1).max(60).optional(),
    /** Shown once it is sent, unless the success page is a published entry. */
    successMessage: z.string().trim().min(1).max(500),
    /** An entry of the site, never a free URL (an open redirect): resolved to its path when sent. */
    successEntry: z.uuid().nullable().default(null),
    /** A form turned off takes no submissions and does not show. */
    enabled: z.boolean().default(true),
    /**
     * Where each submission is sent by email: addresses written by whoever
     * manages forms, never taken from a submission (ADR 0059).
     */
    notify: z
      .array(z.email({ error: "Enter an email address" }).max(254))
      .max(MAX_NOTIFY)
      .refine(
        (list) => new Set(list.map((address) => address.toLowerCase())).size === list.length,
        {
          message: "An address is listed twice",
        },
      )
      .default([]),
    /** An email field of the form: a valid address in it goes in the email's Reply-To. */
    replyTo: z.string().nullable().default(null),
  })
  .superRefine((definition, ctx) => {
    if (definition.replyTo === null) return;
    const field = definition.fields.find((candidate) => candidate.id === definition.replyTo);
    if (field?.type !== "email") {
      ctx.addIssue({
        code: "custom",
        path: ["replyTo"],
        message: "Choose an email field of the form",
      });
    }
  });

export type FormDefinition = z.output<typeof FormDefinitionSchema>;
export type FormDefinitionInput = z.input<typeof FormDefinitionSchema>;

/** A field a form had and no longer has: its last label, so an export still names its column. */
export const RetiredFieldSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  type: z.string(),
});
export type RetiredField = z.output<typeof RetiredFieldSchema>;

/**
 * The fields a form no longer has after an edit, added to those it lost
 * before; a field that comes back is no longer retired.
 */
export function retireFields(
  before: FormDefinition,
  after: FormDefinition,
  retired: readonly RetiredField[],
): RetiredField[] {
  const now = new Set(after.fields.map((field) => field.id));
  const kept = retired.filter((field) => !now.has(field.id));
  const known = new Set(kept.map((field) => field.id));
  for (const field of before.fields) {
    if (!now.has(field.id) && !known.has(field.id)) {
      kept.push({ id: field.id, label: field.label, type: field.type });
    }
  }
  return kept;
}

/** A value from an HTML form or JSON: text trimmed, and empty text as not sent. */
const text = (value: unknown) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

/** A checkbox: `on` from an HTML form, `true` from JSON; unchecked when absent or empty. */
const checked = (value: unknown) => {
  if (value === true || value === "on" || value === "true") return true;
  if (value === undefined || value === false || value === "" || value === "false") return false;
  return value;
};

function fieldSchema(field: Field): z.ZodType {
  switch (field.type) {
    case "text":
    case "textarea": {
      const value = z.string().max(field.maxLength);
      return z.preprocess(text, field.required ? value : value.optional());
    }
    case "email": {
      const value = z.email().max(field.maxLength);
      return z.preprocess(text, field.required ? value : value.optional());
    }
    case "select": {
      // Checked against the stored options, never against what was sent.
      const value = z.enum(field.options.map((option) => option.value) as [string, ...string[]]);
      return z.preprocess(text, field.required ? value : value.optional());
    }
    case "checkbox":
      return z.preprocess(checked, field.required ? z.literal(true) : z.boolean());
  }
}

import { APPEARANCE_FIELD, CONSENT_FIELD } from "./names.ts";

export { CONSENT_FIELD };

/**
 * The schema of a form's submissions, from its stored definition: its id,
 * each field, and the consent box when it has one, which must be checked.
 * Nothing else is taken.
 */
export function submissionSchema(id: string, definition: FormDefinition) {
  const shape: Record<string, z.ZodType> = {
    form: z.literal(id),
    // Which showing on the page sent it, so a plain form comes back to that one.
    [APPEARANCE_FIELD]: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/)
      .optional(),
  };
  for (const field of definition.fields) shape[field.id] = fieldSchema(field);
  if (definition.consent !== null) shape[CONSENT_FIELD] = z.preprocess(checked, z.literal(true));
  return z.strictObject(shape);
}

/** The fields' labels by name, for the core's error page. */
export function fieldLabels(definition: FormDefinition): Record<string, string> {
  const labels: Record<string, string> = Object.fromEntries(
    definition.fields.map((field) => [field.id, field.label]),
  );
  if (definition.consent !== null) labels[CONSENT_FIELD] = definition.consent.text.slice(0, 200);
  return labels;
}

/** A form's id: a UUID, checked before any lookup. */
export const FormIdSchema = z.uuid();
