// The form editor's draft, and what it checks before sending (the server checks
// again). Plain data and functions: no React, no Zod (the admin bundle stays
// small), so the tests run in Node. Types only from the definition's schema.
import type { FieldType, FormDefinition, RetiredField } from "../definition.ts";

/** The definition's bounds, kept equal to `definition.ts` by a test. */
export const LIMITS = {
  fields: 48,
  options: 50,
  title: 200,
  label: 200,
  help: 500,
  optionValue: 100,
  consent: 1000,
  submitLabel: 60,
  successMessage: 500,
  value: 10_000,
  email: 254,
  notify: 10,
} as const;

export const FIELD_TYPES = [
  "text",
  "email",
  "textarea",
  "select",
  "checkbox",
] as const satisfies readonly FieldType[];

const RESERVED = new Set(["form", "consent", "cms_website"]);
/** A first check of an address; the server checks it as the core does. */
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELD_ID = /^[a-z][a-z0-9_]{0,39}$/;

/** What a new field of a type starts with as its maximum length. */
export const DEFAULT_MAX_LENGTH: Partial<Record<FieldType, number>> = {
  text: 200,
  email: 254,
  textarea: 2000,
};

export interface DraftOption {
  /** Stable while editing: React keys, never sent. */
  readonly key: string;
  value: string;
  label: string;
}

export interface DraftField {
  readonly key: string;
  type: FieldType;
  id: string;
  /** Whether the admin wrote the name: until then it follows the label. */
  idEdited: boolean;
  label: string;
  help: string;
  required: boolean;
  /** As typed. */
  maxLength: string;
  options: DraftOption[];
}

export interface Draft {
  title: string;
  fields: DraftField[];
  consent: boolean;
  consentText: string;
  submitLabel: string;
  successMessage: string;
  successEntry: string | null;
  enabled: boolean;
  /** The addresses to notify, one per line, as typed. */
  notify: string;
  /** The key of the email field whose address goes in the Reply-To. */
  replyTo: string | null;
}

/** A form as the plugin's routes give it. */
export interface FormResponse {
  readonly id: string;
  readonly version: number;
  readonly definition: FormDefinition;
  readonly retired: readonly RetiredField[];
  readonly submissions: number;
  readonly successPath: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** A form a block can show. */
export interface FormChoice {
  readonly id: string;
  readonly title: string;
  readonly enabled: boolean;
}

export interface SubmittedField {
  readonly id: string;
  readonly label: string;
  readonly type: string;
}

export interface Submission {
  readonly id: string;
  readonly form: string;
  readonly at: string;
  readonly data: Readonly<Record<string, string | boolean>>;
  readonly fields: readonly SubmittedField[];
  readonly consent: { readonly text: string; readonly at: string } | null;
}

let counter = 0;
/** A key for a new item of a list being edited. */
export const newKey = () => `k${++counter}`;

/** A field's name from its label: `Full name` → `full_name`, never one taken or reserved. */
export function fieldIdFrom(label: string, taken: ReadonlySet<string>): string {
  const base =
    label
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^[^a-z]+/, "")
      .replace(/_+$/, "")
      .slice(0, 36) || "field";
  let id = base;
  for (let n = 2; taken.has(id) || RESERVED.has(id); n++) id = `${base}_${n}`;
  return id;
}

export function newField(type: FieldType, taken: ReadonlySet<string>): DraftField {
  return {
    key: newKey(),
    type,
    id: fieldIdFrom("", taken),
    idEdited: false,
    label: "",
    help: "",
    required: false,
    maxLength: String(DEFAULT_MAX_LENGTH[type] ?? ""),
    options: type === "select" ? [{ key: newKey(), value: "", label: "" }] : [],
  };
}

/** A field's type changed: what no longer applies goes, what it needs comes. */
export function withType(field: DraftField, type: FieldType): DraftField {
  return {
    ...field,
    type,
    maxLength: String(DEFAULT_MAX_LENGTH[type] ?? ""),
    options:
      type !== "select"
        ? []
        : field.options.length > 0
          ? field.options
          : [{ key: newKey(), value: "", label: "" }],
  };
}

/** A field's label changed: its name follows, until the admin writes one. */
export function withLabel(field: DraftField, label: string, fields: readonly DraftField[]) {
  if (field.idEdited) return { ...field, label };
  const taken = new Set(fields.filter((f) => f.key !== field.key).map((f) => f.id));
  return { ...field, label, id: fieldIdFrom(label, taken) };
}

export function emptyDraft(): Draft {
  return {
    title: "",
    fields: [newField("text", new Set())],
    consent: false,
    consentText: "",
    submitLabel: "",
    successMessage: "",
    successEntry: null,
    enabled: true,
    notify: "",
    replyTo: null,
  };
}

export function toDraft(definition: FormDefinition): Draft {
  const fields: DraftField[] = definition.fields.map((field) => ({
    key: newKey(),
    type: field.type,
    id: field.id,
    idEdited: true,
    label: field.label,
    help: field.help ?? "",
    required: field.required,
    maxLength: "maxLength" in field ? String(field.maxLength) : "",
    options:
      field.type === "select" ? field.options.map((option) => ({ key: newKey(), ...option })) : [],
  }));
  return {
    title: definition.title,
    fields,
    consent: definition.consent !== null,
    consentText: definition.consent?.text ?? "",
    submitLabel: definition.submitLabel ?? "",
    successMessage: definition.successMessage,
    successEntry: definition.successEntry,
    enabled: definition.enabled,
    notify: definition.notify.join("\n"),
    replyTo: fields.find((field) => field.id === definition.replyTo)?.key ?? null,
  };
}

/** The addresses typed, one per line, the empty lines left out. */
export function notifyList(notify: string): string[] {
  return notify
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** The email fields a Reply-To can come from. */
export function replyToFields(draft: Draft): DraftField[] {
  return draft.fields.filter((field) => field.type === "email");
}

/** The body the routes take: trimmed, empty optional texts left out. */
export function toDefinition(draft: Draft): Record<string, unknown> {
  const text = (value: string) => value.trim();
  const optional = (name: string, value: string) =>
    text(value) === "" ? {} : { [name]: text(value) };
  return {
    title: text(draft.title),
    fields: draft.fields.map((field) => ({
      id: field.id,
      type: field.type,
      label: text(field.label),
      ...optional("help", field.help),
      required: field.required,
      ...(DEFAULT_MAX_LENGTH[field.type] !== undefined && {
        maxLength: Number(field.maxLength),
      }),
      ...(field.type === "select" && {
        options: field.options.map((option) => ({
          value: text(option.value),
          label: text(option.label),
        })),
      }),
    })),
    consent: draft.consent ? { text: text(draft.consentText) } : null,
    ...optional("submitLabel", draft.submitLabel),
    successMessage: text(draft.successMessage),
    successEntry: draft.successEntry,
    enabled: draft.enabled,
    notify: notifyList(draft.notify),
    replyTo: replyToFields(draft).find((field) => field.key === draft.replyTo)?.id ?? null,
  };
}

/** What is wrong with a value, as a key of the plugin's texts and its parameters. */
export interface Problem {
  readonly text:
    | "required"
    | "tooLong"
    | "badId"
    | "reservedId"
    | "duplicateId"
    | "duplicateOption"
    | "outOfRange"
    | "checkValue"
    | "badAddress"
    | "tooManyAddresses"
    | "duplicateAddress";
  readonly max?: number;
}

/**
 * Where a problem is: `title`, `consentText`, `successMessage`, `submitLabel`,
 * `fields`, `<field key>.<label|id|help|maxLength|options>`, and
 * `<field key>.<option key>.<value|label>`.
 */
export type Problems = Readonly<Record<string, Problem>>;

/** What the editor checks before saving; the server checks again. */
export function checkDraft(draft: Draft): Problems {
  const problems: Record<string, Problem> = {};
  const text = (path: string, value: string, max: number, required = true) => {
    const trimmed = value.trim();
    if (required && trimmed === "") problems[path] = { text: "required" };
    else if (trimmed.length > max) problems[path] = { text: "tooLong", max };
  };
  text("title", draft.title, LIMITS.title);
  if (draft.fields.length === 0) problems["fields"] = { text: "required" };
  const ids = new Set<string>();
  for (const field of draft.fields) {
    const at = (name: string) => `${field.key}.${name}`;
    text(at("label"), field.label, LIMITS.label);
    text(at("help"), field.help, LIMITS.help, false);
    if (!FIELD_ID.test(field.id)) problems[at("id")] = { text: "badId" };
    else if (RESERVED.has(field.id)) problems[at("id")] = { text: "reservedId" };
    else if (ids.has(field.id)) problems[at("id")] = { text: "duplicateId" };
    ids.add(field.id);
    const highest = field.type === "email" ? LIMITS.email : LIMITS.value;
    if (DEFAULT_MAX_LENGTH[field.type] !== undefined) {
      const n = Number(field.maxLength);
      if (field.maxLength.trim() === "" || !Number.isInteger(n) || n < 1 || n > highest) {
        problems[at("maxLength")] = { text: "outOfRange", max: highest };
      }
    }
    if (field.type === "select") {
      if (field.options.length === 0) problems[at("options")] = { text: "required" };
      const values = new Set<string>();
      for (const option of field.options) {
        const value = option.value.trim();
        text(`${at(option.key)}.value`, option.value, LIMITS.optionValue);
        text(`${at(option.key)}.label`, option.label, LIMITS.label);
        if (value !== "" && values.has(value)) {
          problems[`${at(option.key)}.value`] = { text: "duplicateOption" };
        }
        values.add(value);
      }
    }
  }
  if (draft.consent) text("consentText", draft.consentText, LIMITS.consent);
  text("submitLabel", draft.submitLabel, LIMITS.submitLabel, false);
  text("successMessage", draft.successMessage, LIMITS.successMessage);
  const addresses = notifyList(draft.notify);
  const lower = addresses.map((address) => address.toLowerCase());
  if (addresses.some((address) => !ADDRESS.test(address) || address.length > LIMITS.email)) {
    problems["notify"] = { text: "badAddress" };
  } else if (addresses.length > LIMITS.notify) {
    problems["notify"] = { text: "tooManyAddresses", max: LIMITS.notify };
  } else if (new Set(lower).size !== lower.length) {
    problems["notify"] = { text: "duplicateAddress" };
  }
  return problems;
}

interface ServerIssue {
  readonly path: readonly (string | number)[];
}

/**
 * The server's issues (ADR 0017), at the draft's places: a field by its
 * position becomes its key. What the editor does not show goes to `form`.
 */
export function serverProblems(body: unknown, draft: Draft): Problems {
  const issues =
    typeof body === "object" && body !== null && "error" in body
      ? ((body as { error?: { issues?: unknown } }).error?.issues ?? [])
      : [];
  const problems: Record<string, Problem> = {};
  for (const issue of Array.isArray(issues) ? (issues as ServerIssue[]) : []) {
    // ["body", ("definition",)? …]
    const path = issue.path.slice(issue.path[1] === "definition" ? 2 : 1);
    const [first, index, name, optionIndex, optionName] = path;
    let at = "form";
    if (first === "fields" && typeof index === "number") {
      const field = draft.fields[index];
      if (field !== undefined) {
        at =
          name === "options" && typeof optionIndex === "number"
            ? `${field.key}.${field.options[optionIndex]?.key ?? ""}.${String(optionName ?? "value")}`
            : `${field.key}.${String(name ?? "label")}`;
      }
    } else if (first === "consent") {
      at = "consentText";
    } else if (first === "notify" || first === "replyTo") {
      at = first;
    } else if (
      typeof first === "string" &&
      ["title", "submitLabel", "successMessage"].includes(first)
    ) {
      at = first;
    }
    problems[at] ??= { text: "checkValue" };
  }
  return problems;
}

/**
 * The columns of the submissions read: every field any of them has, in the
 * order the newest one sent them, with the label it was sent with.
 */
export function submissionColumns(items: readonly Submission[]): SubmittedField[] {
  const columns: SubmittedField[] = [];
  const known = new Set<string>();
  for (const item of items) {
    for (const field of item.fields) {
      if (known.has(field.id)) continue;
      known.add(field.id);
      columns.push(field);
    }
  }
  return columns;
}
