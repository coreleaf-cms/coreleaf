import {
  documentRules,
  type Field,
  fieldsToObject,
  issuesFromZod,
  type SchemaIssue,
  type ValidationMode,
  type Values,
  withoutNulls,
} from "@coreleaf/schema";

/**
 * The form's own check before sending: the server's schema for the fields
 * (`@coreleaf/schema`), on the values as the server reads them (`null` is no
 * value). A help only: the server stays the authority (slugs in use,
 * references that exist, the editor's document schema).
 *
 * Issues are located as the server locates them, under `["body", "values"]`,
 * so `fieldErrors()` maps both the same way.
 */
export function formIssues(
  fields: readonly Field[],
  mode: ValidationMode,
  values: Values,
): SchemaIssue[] {
  const input = withoutNulls(values);
  const result = fieldsToObject(fields, documentRules({}), mode).safeParse(input);
  return result.success ? [] : issuesFromZod(result.error, input, ["body", "values"]);
}

/** The same check for one field, when it loses the focus: never the whole schema. */
export function fieldIssues(field: Field, mode: ValidationMode, values: Values): SchemaIssue[] {
  return formIssues([field], mode, { [field.name]: values[field.name] ?? null });
}
