import type { Field, Subfield } from "./collection.ts";

/**
 * The values of an entry or a singleton, as the API takes them: shared by the
 * server and the admin, so both read "no value" and defaults the same way.
 */
export type Values = Record<string, unknown>;

/** A default is a string, a number, a boolean or a list of strings: lists are copied. */
const copyOf = (value: unknown): unknown => (Array.isArray(value) ? [...value] : value);

/** Stored values use `null` for "no value"; the entry schemas expect the key to be absent. */
export function withoutNulls(values: Values): Values {
  const out: Values = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === null) continue;
    if (Array.isArray(value)) {
      out[key] = value.map((item) =>
        item !== null && typeof item === "object" && !Array.isArray(item)
          ? withoutNulls(item as Values)
          : item,
      );
    } else if (typeof value === "object" && !isDocument(value)) {
      const group = withoutNulls(value as Values);
      if (Object.keys(group).length > 0) out[key] = group;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function isDocument(value: object): boolean {
  return "type" in value && (value as { type: unknown }).type === "doc";
}

/** Field defaults for values the input leaves out, also inside group items. */
export function withDefaults(fields: readonly (Field | Subfield)[], values: Values): Values {
  const out: Values = { ...values };
  for (const field of fields) {
    const value = out[field.name];
    if (value === undefined && "default" in field && field.default !== undefined) {
      out[field.name] = copyOf(field.default);
    } else if (field.type === "group" && value !== undefined && value !== null) {
      out[field.name] = Array.isArray(value)
        ? value.map((item) =>
            item !== null && typeof item === "object"
              ? withDefaults(field.fields, item as Values)
              : item,
          )
        : typeof value === "object"
          ? withDefaults(field.fields, value as Values)
          : value;
    }
  }
  return out;
}

/** Every field with no value (`null`, `[]` for lists, a group of `null`s), or its default. */
export function emptyValues(fields: readonly (Field | Subfield)[]): Values {
  const out: Values = {};
  for (const field of fields) {
    if ("default" in field && field.default !== undefined) {
      out[field.name] = copyOf(field.default);
    } else if (field.type === "group") {
      out[field.name] = field.multiple ? [] : emptyValues(field.fields);
    } else {
      out[field.name] = "multiple" in field && field.multiple ? [] : null;
    }
  }
  return out;
}
