import { missingReferences, type ReferenceTarget, type Session } from "@coreleaf/db";
import {
  type ContentRegistry,
  DocumentSchema,
  type Field,
  issuesFromZod,
  type Subfield,
  type Values,
} from "@coreleaf/schema";
import type { z } from "zod";
import { ValidationError, type ValidationIssue } from "./errors.ts";
import { baseContent } from "./rich-text.ts";

/** Helpers shared by the entries and singletons services. */

/** The issues of a failed parse of `input`, with their codes (ADR 0017). */
export function zodIssues(
  error: z.ZodError,
  input: unknown,
  prefix: (string | number)[],
): ValidationIssue[] {
  return issuesFromZod(error, input, prefix);
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(zodIssues(result.error, input, []));
  return result.data;
}

/** Every referenced id by target, with the path of the field that holds it. */
export function collectReferences(
  fields: readonly (Field | Subfield)[],
  values: Values,
  prefix: (string | number)[],
  out: { target: ReferenceTarget; key: string; path: (string | number)[]; id: string }[],
  content: ContentRegistry = baseContent,
): void {
  for (const field of fields) {
    const value = values[field.name];
    if (value === undefined || value === null) continue;
    const path = [...prefix, field.name];
    if (field.type === "richText") {
      // Media inside rich text is referenced like that of media fields.
      const document = DocumentSchema.safeParse(value);
      if (!document.success) continue;
      const target: ReferenceTarget = { kind: "media" };
      for (const media of content.mediaReferences(document.data)) {
        out.push({
          target,
          key: JSON.stringify(target),
          path: [...path, ...media.path],
          id: media.id,
        });
      }
      continue;
    }
    if (field.type === "group") {
      const items = Array.isArray(value) ? value : [value];
      items.forEach((item, i) => {
        if (item !== null && typeof item === "object") {
          collectReferences(
            field.fields,
            item as Values,
            Array.isArray(value) ? [...path, i] : path,
            out,
            content,
          );
        }
      });
      continue;
    }
    const target: ReferenceTarget | null =
      field.type === "relation"
        ? { kind: "entry", collection: field.to }
        : field.type === "media"
          ? { kind: "media" }
          : field.type === "term"
            ? { kind: "term", taxonomy: field.taxonomy }
            : null;
    if (target === null) continue;
    const key = JSON.stringify(target);
    const ids = Array.isArray(value) ? value : [value];
    ids.forEach((id, i) => {
      if (typeof id === "string") {
        out.push({ target, key, path: Array.isArray(value) ? [...path, i] : path, id });
      }
    });
  }
}

/** Every reference (relation, media, term) must exist; issues point at the value. */
export async function checkReferences(
  session: Session,
  fields: readonly (Field | Subfield)[],
  values: Values,
  content: ContentRegistry = baseContent,
): Promise<void> {
  const references: Parameters<typeof collectReferences>[3] = [];
  collectReferences(fields, values, ["values"], references, content);
  const issues: ValidationIssue[] = [];
  const byTarget = Map.groupBy(references, (r) => r.key);
  for (const group of byTarget.values()) {
    const [first] = group;
    if (first === undefined) continue;
    const missing = new Set(
      await missingReferences(
        session,
        first.target,
        group.map((r) => r.id),
      ),
    );
    for (const reference of group) {
      if (missing.has(reference.id)) {
        issues.push({
          path: reference.path,
          message: `Not found: "${reference.id}"`,
          code: "not_found",
        });
      }
    }
  }
  if (issues.length > 0) throw new ValidationError(issues);
}
