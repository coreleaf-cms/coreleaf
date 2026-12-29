import { type FieldInput, foldForSearch, MAX_SLUG_LENGTH, slugify } from "@coreleaf/schema";
import type { FieldRenameSchema, OptionChangeSchema } from "@coreleaf/sdk";
import type { z } from "zod";

type FieldRename = z.infer<typeof FieldRenameSchema>;
type OptionChange = z.infer<typeof OptionChangeSchema>;

/**
 * The fields of a definition while it is edited (D3 of phase 2 task 9): each
 * field and each option keeps a stable key and the identifier it had when it
 * was loaded, so a changed identifier becomes a declared rename, never a
 * removal and an addition. Labels and identifiers are separate: a new field's
 * name follows its label until it is saved or edited by hand.
 */

export interface OptionDraft {
  key: string;
  /** The value it was loaded with; `null` for an option added in this edit. */
  origin: string | null;
  value: string;
  label: string;
  /** The value was written by hand: it no longer follows the label. */
  valueEdited: boolean;
}

/** An option removed in this edit, and where its stored values go: undecided until the dry run asks. */
export interface RemovedOption {
  value: string;
  /** Another option, `null` to empty the values, `undefined` while undecided. */
  to?: string | null | undefined;
}

export interface FieldDraft {
  key: string;
  /** The name it was loaded with; `null` for a field added in this edit. */
  origin: string | null;
  /** The name was written by hand: it no longer follows the label. */
  nameEdited: boolean;
  /** Every property of the field but `fields` (a group's) and `options` (a select's). */
  field: Record<string, unknown> & { name: string; label: string; type: string };
  options: OptionDraft[];
  removedOptions: RemovedOption[];
  subfields: FieldDraft[];
}

let counter = 0;
const nextKey = () => `k${++counter}`;

/** A camelCase field name made from a label: "Fecha de publicación" → "fechaDePublicacion". */
export function nameFromLabel(label: string): string {
  const words = foldForSearch(label)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word !== "");
  const name = words
    .map((word, i) => (i === 0 ? word : `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`))
    .join("");
  const leading = /^[a-z]/.test(name) ? name : name === "" ? "" : `field${name}`;
  return leading.slice(0, 30);
}

/** An option value made from its label: "Muy grande" → "muy-grande". */
export const valueFromLabel = (label: string) => slugify(label);

/** A definition slug made from its label, within the slug's length. */
export function slugFromLabel(label: string): string {
  const slug = slugify(label).slice(0, MAX_SLUG_LENGTH).replace(/-+$/, "");
  return /^[a-z]/.test(slug) ? slug : "";
}

function optionDrafts(options: unknown): OptionDraft[] {
  if (!Array.isArray(options)) return [];
  return options.map((option: { value: string; label: string }) => ({
    key: nextKey(),
    origin: option.value,
    value: option.value,
    label: option.label,
    valueEdited: true,
  }));
}

/** The drafts of stored fields. */
export function draftFields(fields: readonly FieldInput[]): FieldDraft[] {
  return fields.map((input) => {
    const {
      fields: subfields,
      options,
      ...field
    } = input as FieldInput & {
      fields?: FieldInput[];
      options?: unknown;
    };
    return {
      key: nextKey(),
      origin: input.name,
      nameEdited: true,
      field,
      options: optionDrafts(options),
      removedOptions: [],
      subfields: draftFields(subfields ?? []),
    };
  });
}

/** A field added in this edit; its name follows its label. */
export function newField(type: string, label = ""): FieldDraft {
  const field: FieldDraft["field"] = { name: nameFromLabel(label), label, type };
  return {
    key: nextKey(),
    origin: null,
    nameEdited: false,
    field,
    options: type === "select" ? [newOption("")] : [],
    removedOptions: [],
    subfields: type === "group" ? [newField("text")] : [],
  };
}

export function newOption(label: string): OptionDraft {
  return { key: nextKey(), origin: null, value: valueFromLabel(label), label, valueEdited: false };
}

/** A new label; a new field's name, or a new option's value, follows it until edited by hand. */
export function withLabel(draft: FieldDraft, label: string): FieldDraft {
  const name = draft.origin === null && !draft.nameEdited ? nameFromLabel(label) : draft.field.name;
  return { ...draft, field: { ...draft.field, label, name } };
}

export function withName(draft: FieldDraft, name: string): FieldDraft {
  return { ...draft, nameEdited: true, field: { ...draft.field, name } };
}

export function withOptionLabel(option: OptionDraft, label: string): OptionDraft {
  const value =
    option.origin === null && !option.valueEdited ? valueFromLabel(label) : option.value;
  return { ...option, label, value };
}

/** Removes an option; a stored one is remembered, for its values to go somewhere. */
export function withoutOption(draft: FieldDraft, key: string): FieldDraft {
  const option = draft.options.find((o) => o.key === key);
  if (option === undefined) return draft;
  return {
    ...draft,
    options: draft.options.filter((o) => o.key !== key),
    removedOptions:
      option.origin === null
        ? draft.removedOptions
        : [...draft.removedOptions, { value: option.origin }],
  };
}

/** Where the values of a removed option go, once the dry run showed it in use. */
export function withRemovedOptionTarget(
  draft: FieldDraft,
  value: string,
  to: string | null,
): FieldDraft {
  return {
    ...draft,
    removedOptions: draft.removedOptions.map((r) => (r.value === value ? { ...r, to } : r)),
  };
}

/** The fields as the definition stores them. */
export function buildFields(drafts: readonly FieldDraft[]): FieldInput[] {
  return drafts.map((draft) => {
    const field: Record<string, unknown> = { ...draft.field };
    if (draft.field.type === "select") {
      field["options"] = draft.options.map(({ value, label }) => ({ value, label }));
    }
    if (draft.field.type === "group") field["fields"] = buildFields(draft.subfields);
    return field as FieldInput;
  });
}

/**
 * The renames and option changes that the edit declares: a stored field whose
 * name changed, a stored option whose value changed, a removed option whose
 * values have a target. Paths are dotted for subfields (`seo.title`).
 */
export function declaredChanges(drafts: readonly FieldDraft[]): {
  renames: FieldRename[];
  optionChanges: OptionChange[];
} {
  const renames: FieldRename[] = [];
  const optionChanges: OptionChange[] = [];
  const walk = (list: readonly FieldDraft[], from: string, to: string) => {
    for (const draft of list) {
      if (draft.origin === null) continue;
      const before = `${from}${draft.origin}`;
      const after = `${to}${draft.field.name}`;
      if (before !== after) renames.push({ from: before, to: after });
      if (draft.field.type === "select") {
        for (const option of draft.options) {
          if (option.origin !== null && option.origin !== option.value) {
            optionChanges.push({ field: after, from: option.origin, to: option.value });
          }
        }
        for (const removed of draft.removedOptions) {
          if (removed.to !== undefined) {
            optionChanges.push({ field: after, from: removed.value, to: removed.to });
          }
        }
      }
      walk(draft.subfields, `${before}.`, `${after}.`);
    }
  };
  walk(drafts, "", "");
  return { renames, optionChanges };
}
