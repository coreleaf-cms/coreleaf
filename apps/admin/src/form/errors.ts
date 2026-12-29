import type { FieldErrors, FieldIssue } from "@coreleaf/sdk";
import { type FormValues, ROW_KEY } from "./values.ts";

/**
 * Where an error belongs, independent of the order of rows: the path of the
 * field with each item of a multiple group named by its row key
 * (`values.gallery.row-3.alt`). An index into a list of plain values (a
 * relation, media or select with `multiple`) names the field itself; an index
 * into a list of objects without row keys (the nodes of a rich text document)
 * stays, so the editor can find the node.
 *
 * Errors are kept by these paths, outside the form library: TanStack Form
 * moves values with their rows but not the errors of their subfields (task 4
 * spike), and the form's errors come from one mapper anyway, `fieldErrors()`.
 */
export function stablePath(dotted: string, values: FormValues): string {
  const [first, ...rest] = dotted.split(".");
  if (first !== "values") return dotted;
  const out = ["values"];
  let current: unknown = values;
  for (let i = 0; i < rest.length; i += 1) {
    const segment = rest[i] ?? "";
    if (Array.isArray(current)) {
      const item = current[Number(segment)];
      // A list of plain values: the error is the field's.
      if (item === null || typeof item !== "object") return out.join(".");
      const key = (item as Record<string, unknown>)[ROW_KEY];
      out.push(typeof key === "string" ? key : segment);
      current = item;
    } else {
      out.push(segment);
      current =
        current !== null && typeof current === "object"
          ? (current as Record<string, unknown>)[segment]
          : undefined;
    }
  }
  return out.join(".");
}

export interface ErrorStore {
  /** The errors of one field, by stable path. */
  field(path: string): readonly FieldIssue[];
  /** The errors of a field and of everything inside it. */
  within(path: string): readonly FieldIssue[];
  /** A value changed as a whole: its errors and those inside are out of date. */
  clearWithin(path: string): void;
  /** Errors of no field: the whole form. */
  form(): readonly FieldIssue[];
  /** Replaces every error, as after sending. */
  setAll(errors: FieldErrors, values: FormValues): void;
  /** Replaces the errors of a field and of what it contains, as after a check on blur. */
  setWithin(prefix: string, errors: FieldErrors, values: FormValues): void;
  /** A value changed: its errors are out of date. */
  clear(path: string): void;
  subscribe(listener: () => void): () => void;
  /** Every stable path with errors, in the order they came. */
  paths(): readonly string[];
}

const NONE: readonly FieldIssue[] = [];

function byStablePath(errors: FieldErrors, values: FormValues): Map<string, FieldIssue[]> {
  const out = new Map<string, FieldIssue[]>();
  for (const [dotted, issues] of Object.entries(errors.fields)) {
    const path = stablePath(dotted, values);
    out.set(path, [...(out.get(path) ?? []), ...issues]);
  }
  return out;
}

const within = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}.`);

export function createErrorStore(): ErrorStore {
  let fields = new Map<string, FieldIssue[]>();
  let form: readonly FieldIssue[] = NONE;
  const listeners = new Set<() => void>();
  // The same list until something changes, as `useSyncExternalStore` needs.
  let deep = new Map<string, readonly FieldIssue[]>();
  const changed = () => {
    deep = new Map();
    for (const listener of listeners) listener();
  };
  return {
    field: (path) => fields.get(path) ?? NONE,
    within(path) {
      let found = deep.get(path);
      if (found === undefined) {
        const all = [...fields].flatMap(([key, issues]) => (within(key, path) ? issues : []));
        found = all.length === 0 ? NONE : all;
        deep.set(path, found);
      }
      return found;
    },
    clearWithin(path) {
      const next = new Map([...fields].filter(([key]) => !within(key, path)));
      if (next.size === fields.size) return;
      fields = next;
      changed();
    },
    form: () => form,
    setAll(errors, values) {
      fields = byStablePath(errors, values);
      form = errors.form.length === 0 ? NONE : errors.form;
      changed();
    },
    setWithin(prefix, errors, values) {
      const next = new Map([...fields].filter(([path]) => !within(path, prefix)));
      for (const [path, issues] of byStablePath(errors, values)) {
        if (within(path, prefix)) next.set(path, issues);
      }
      fields = next;
      changed();
    },
    clear(path) {
      if (!fields.has(path)) return;
      fields = new Map(fields);
      fields.delete(path);
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    paths: () => [...fields.keys()],
  };
}
