import type {
  CollectionInput,
  ContentDocument,
  FieldInput,
  LocationValue,
  SubfieldInput,
} from "@coreleaf/schema";

type AnyField = FieldInput | SubfieldInput;

/** A list when the field is `multiple: true`. */
type Many<F, V> = F extends { multiple: true } ? V[] : V;

/** `decimals > 0` stores an exact decimal, returned as a string. */
type NumberValue<F> = F extends { decimals: infer D extends number }
  ? D extends 0
    ? number
    : number extends D
      ? number | string
      : string
  : number;

type SelectValue<F> = F extends { options: readonly { value: infer V extends string }[] }
  ? V
  : string;

type SubfieldsOf<F> = F extends { fields: readonly (infer S extends SubfieldInput)[] } ? S : never;

/** The value of one field as the core returns it. */
export type FieldValue<
  F extends AnyField,
  Mode extends "draft" | "published" = "draft",
> = F extends {
  type: "text" | "date" | "url" | "email";
}
  ? string
  : F extends { type: "location" }
    ? LocationValue
    : F extends { type: "richText" }
      ? ContentDocument
      : F extends { type: "number" }
        ? NumberValue<F>
        : F extends { type: "boolean" }
          ? boolean
          : F extends { type: "select" }
            ? Many<F, SelectValue<F>>
            : F extends { type: "relation" | "media" | "term" }
              ? Many<F, string>
              : F extends { type: "group" }
                ? Many<F, ValuesOf<SubfieldsOf<F>, Mode>>
                : never;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type ValuesOf<F extends AnyField, Mode extends "draft" | "published"> = Mode extends "draft"
  ? Simplify<{ [K in F as K["name"]]?: FieldValue<K, Mode> }>
  : Simplify<
      { [K in F as K extends { required: true } ? K["name"] : never]: FieldValue<K, Mode> } & {
        [K in F as K extends { required: true } ? never : K["name"]]?: FieldValue<K, Mode>;
      }
    >;

type FieldsOf<C> = C extends { fields: readonly (infer F extends FieldInput)[] } ? F : never;

/**
 * The values of an entry, inferred from a definition made with
 * `defineCollection` or `defineSingleton`. Every field is optional: a draft
 * can be incomplete.
 */
export type DraftEntryValues<C extends Pick<CollectionInput, "fields">> = ValuesOf<
  FieldsOf<C>,
  "draft"
>;

/** Alias of `DraftEntryValues`. */
export type EntryValues<C extends Pick<CollectionInput, "fields">> = DraftEntryValues<C>;

/** The values of a published entry: `required` fields are present. */
export type PublishedEntryValues<C extends Pick<CollectionInput, "fields">> = ValuesOf<
  FieldsOf<C>,
  "published"
>;
