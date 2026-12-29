import type { FormDefinition, RetiredField } from "./definition.ts";

/** Excel reads UTF-8 (accents, ñ) only with it. */
export const BOM = "﻿";

/**
 * A cell a spreadsheet could run as a formula, neutralized with a leading
 * single quote: one starting with `=`, `+`, `-`, `@`, a tab or a carriage
 * return (CSV injection).
 */
export function neutralize(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** A cell: neutralized, then quoted, its quotes doubled. */
export function cell(value: unknown): string {
  const text =
    value === undefined || value === null
      ? ""
      : typeof value === "string"
        ? value
        : typeof value === "boolean" || typeof value === "number"
          ? String(value)
          : JSON.stringify(value);
  return `"${neutralize(text).replaceAll('"', '""')}"`;
}

export const row = (cells: readonly unknown[]): string => `${cells.map(cell).join(",")}\r\n`;

/** A column of the export: a field the form has, or one it had, marked "(removed)". */
export interface Column {
  readonly id: string;
  readonly header: string;
}

/**
 * The columns of a form's export: its fields in their order, then those it
 * no longer has, so every submission's values have a column whatever the
 * form looked like when it was sent. A label used twice takes its field's
 * name too.
 */
export function columnsOf(definition: FormDefinition, retired: readonly RetiredField[]): Column[] {
  const columns = [
    ...definition.fields.map((field) => ({ id: field.id, label: field.label })),
    ...retired.map((field) => ({ id: field.id, label: `${field.label} (removed)` })),
  ];
  const count = new Map<string, number>();
  for (const column of columns) count.set(column.label, (count.get(column.label) ?? 0) + 1);
  return columns.map((column) => ({
    id: column.id,
    header: (count.get(column.label) ?? 0) > 1 ? `${column.label} (${column.id})` : column.label,
  }));
}

/** The fixed columns, before the fields'. */
export const FIXED_HEADERS = ["Submission", "Submitted at"] as const;
/**
 * After the fields': when consent was given and its exact text. Always
 * there, since a form may have asked for it before an edit.
 */
export const CONSENT_HEADERS = ["Consent given at", "Consent text"] as const;

export function headerRow(columns: readonly Column[]): string {
  return row([...FIXED_HEADERS, ...columns.map((column) => column.header), ...CONSENT_HEADERS]);
}

/** A stored submission, as the export reads it. */
export interface ExportedSubmission {
  readonly id: string;
  readonly at: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly consent: { readonly text: string; readonly at: string } | null;
}

export function submissionRow(submission: ExportedSubmission, columns: readonly Column[]): string {
  return row([
    submission.id,
    submission.at,
    ...columns.map((column) => submission.data[column.id]),
    submission.consent?.at ?? "",
    submission.consent?.text ?? "",
  ]);
}
