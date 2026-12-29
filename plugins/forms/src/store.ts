import type { PluginContext, PluginRow, PluginValue } from "@coreleaf/plugin-kit";
import { z } from "zod";
import {
  type FormDefinition,
  FormDefinitionSchema,
  FormIdSchema,
  type RetiredField,
  RetiredFieldSchema,
} from "./definition.ts";

/** A stored form. */
export interface StoredForm {
  readonly id: string;
  readonly definition: FormDefinition;
  readonly retired: readonly RetiredField[];
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** A field as a submission keeps it: what the form looked like when it was sent. */
export const SubmittedFieldSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  type: z.string(),
});

export const ConsentSchema = z.strictObject({ text: z.string(), at: z.string() });

/** A stored submission. */
export const SubmissionSchema = z.strictObject({
  id: z.string(),
  form: z.string(),
  at: z.string(),
  data: z.record(z.string(), z.unknown()),
  fields: z.array(SubmittedFieldSchema),
  consent: ConsentSchema.nullable(),
});
export type Submission = z.output<typeof SubmissionSchema>;

/** A value as a JSON column holds it: what JSON writes, without the keys left undefined. */
export const asJson = (value: unknown): PluginValue =>
  JSON.parse(JSON.stringify(value)) as PluginValue;

/** A UUIDv7: ordered by time, so submissions page by their id. */
export function uuidv7(now: number = Date.now()): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let time = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * A row as a stored form; `null` when it no longer reads as one, which the
 * plugin treats as missing, and logs.
 */
function formOf(row: PluginRow, context: PluginContext): StoredForm | null {
  const definition = FormDefinitionSchema.safeParse(row["definition"]);
  const retired = z.array(RetiredFieldSchema).safeParse(row["retired"]);
  if (!definition.success || !retired.success) {
    context.logger.warn(`The stored form ${String(row["id"])} does not read as a form`);
    return null;
  }
  return {
    id: String(row["id"]),
    definition: definition.data,
    retired: retired.data,
    version: Number(row["version"]),
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"]),
  };
}

/** A form by its id, checked as a UUID before any lookup; `null` when there is none. */
export async function readForm(context: PluginContext, id: unknown): Promise<StoredForm | null> {
  const parsed = FormIdSchema.safeParse(id);
  if (!parsed.success) return null;
  const [row] = await context.tables.select("forms", { id: parsed.data }, { limit: 1 });
  return row === undefined ? null : formOf(row, context);
}

/** Every form, oldest first; a site has at most this many. */
export const MAX_FORMS = 1000;

export async function listForms(context: PluginContext): Promise<StoredForm[]> {
  const rows = await context.tables.select(
    "forms",
    {},
    { order: { columns: ["id"] }, limit: MAX_FORMS },
  );
  return rows.flatMap((row) => formOf(row, context) ?? []);
}

export function submissionOf(row: PluginRow): Submission | null {
  const parsed = SubmissionSchema.safeParse(row);
  return parsed.success ? parsed.data : null;
}
