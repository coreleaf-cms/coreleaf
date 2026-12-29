import type { Field, Subfield, Values } from "@coreleaf/schema";

/**
 * The values a generated form holds. They are the API's values (ADR 0007), with
 * one addition: each item of a multiple group has a stable key under `ROW_KEY`,
 * React's key for its row and the name of the row in error paths. It is never sent.
 */
export type FormValues = Record<string, unknown>;

export const ROW_KEY = "__row";

type AnyField = Field | Subfield;

let rows = 0;
/** A key for a new row, unique in the page. */
export const newRowKey = (): string => {
  rows += 1;
  return `row-${rows}`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Values of the API (with `null` for no value) as the form holds them. */
export function toFormValues(fields: readonly AnyField[], values: Values): FormValues {
  const out: FormValues = { ...values };
  for (const field of fields) {
    const value = values[field.name];
    if (field.type !== "group") continue;
    if (field.multiple) {
      out[field.name] = (Array.isArray(value) ? value : []).map((item) => ({
        ...toFormValues(field.fields, isRecord(item) ? item : {}),
        [ROW_KEY]: newRowKey(),
      }));
    } else if (isRecord(value)) {
      out[field.name] = toFormValues(field.fields, value);
    }
  }
  return out;
}

/** A value an input left empty. */
const isEmpty = (value: unknown) => value === undefined || value === "" || value === null;

/**
 * What the form sends: no row keys, and `null` for every empty value, text
 * included, so "required to publish" means the same as on the server.
 * Values the form does not know (a rich text document, a select option that
 * no longer exists) pass through as they are.
 */
export function toRequestValues(fields: readonly AnyField[], values: FormValues): Values {
  const out: Values = {};
  for (const field of fields) {
    const value = values[field.name];
    switch (field.type) {
      case "group":
        if (field.multiple) {
          out[field.name] = (Array.isArray(value) ? value : []).map((item) =>
            toRequestValues(field.fields, isRecord(item) ? item : {}),
          );
        } else {
          out[field.name] = isRecord(value) ? toRequestValues(field.fields, value) : null;
        }
        break;
      case "richText":
        // The editor's document, or one it left untouched.
        out[field.name] = value ?? null;
        break;
      case "boolean":
        out[field.name] = typeof value === "boolean" ? value : null;
        break;
      case "location":
        out[field.name] = locationValue(value);
        break;
      default:
        if ("multiple" in field && field.multiple) {
          out[field.name] = Array.isArray(value) ? value.filter((item) => !isEmpty(item)) : [];
        } else {
          out[field.name] = isEmpty(value) ? null : value;
        }
    }
  }
  return out;
}

/**
 * A place as the form sends it: `null` when its three inputs are empty, else
 * all three, so a missing coordinate is the field's issue on the server too.
 */
export function locationValue(value: unknown): unknown {
  if (!isRecord(value)) return null;
  const lat = isEmpty(value["lat"]) ? null : value["lat"];
  const lng = isEmpty(value["lng"]) ? null : value["lng"];
  const address =
    typeof value["address"] === "string" && value["address"].trim() !== ""
      ? value["address"]
      : null;
  return lat === null && lng === null && address === null ? null : { lat, lng, address };
}
