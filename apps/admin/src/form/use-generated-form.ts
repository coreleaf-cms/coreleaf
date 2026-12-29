import type { Field, ValidationMode, Values } from "@coreleaf/schema";
import { fieldErrors } from "@coreleaf/sdk";
import { useForm, useSelector } from "@tanstack/react-form";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { createErrorStore, type ErrorStore } from "./errors.ts";
import { fieldIssues, formIssues } from "./validate.ts";
import { type FormValues, toFormValues, toRequestValues } from "./values.ts";

const useFormApi = (defaultValues: FormValues) => useForm({ defaultValues });
export type FormApi = ReturnType<typeof useFormApi>;

export interface GeneratedForm {
  form: FormApi;
  fields: readonly Field[];
  errors: ErrorStore;
  /** Whether the values differ from the ones the form started with. */
  dirty: boolean;
  /**
   * Checks every field in `mode` and, when the check passes, sends the values.
   * The server's errors and the form's own go to the same store. Resolves to
   * whether the values were sent and accepted.
   */
  submit(
    mode: ValidationMode,
    send: (values: Values) => Promise<void>,
    /** An error the screen deals with itself (a conflict): not shown as a form error. */
    handled?: (error: unknown) => boolean,
  ): Promise<boolean>;
  /**
   * Leaves a field out of what is sent: its stored value is one the form must
   * not write back (a document the editor does not understand).
   */
  setWithheld(fieldName: string, withheld: boolean): void;
  /** The values as a request sends them. */
  values(): Values;
  /** A field lost the focus: checked on its own, but only after a first submit. */
  check(fieldName: string): void;
  /** Starts again from these values, as after a save. */
  reset(values: Values): void;
}

/**
 * The state of a generated form: TanStack Form for the values (task 4 spike),
 * the admin's own store for the errors.
 *
 * When fields are checked: all of them on submit; one field when it loses the
 * focus, only after the first submit; never the whole schema on each keystroke.
 */
export function useGeneratedForm(fields: readonly Field[], initial: Values): GeneratedForm {
  // Kept in state: TanStack Form puts its default values back when they change
  // while nothing is touched, so they change only with `reset`.
  const [defaults, setDefaults] = useState(() => toFormValues(fields, initial));
  const form = useFormApi(defaults);
  const [errors] = useState(createErrorStore);
  const lastMode = useRef<ValidationMode | null>(null);
  const dirty = useSelector(form.store, (state) => state.isDirty);
  const withheld = useRef(new Set<string>());
  const setWithheld = useCallback((name: string, on: boolean) => {
    if (on) withheld.current.add(name);
    else withheld.current.delete(name);
  }, []);
  const byName = useMemo(() => new Map(fields.map((field) => [field.name, field])), [fields]);

  const submit = useCallback(
    async (
      mode: ValidationMode,
      send: (values: Values) => Promise<void>,
      handled?: (error: unknown) => boolean,
    ) => {
      lastMode.current = mode;
      const snapshot = form.state.values;
      const values = toRequestValues(fields, snapshot);
      for (const name of withheld.current) delete values[name];
      // A withheld value is the server's to judge.
      const issues = formIssues(
        fields.filter((field) => !withheld.current.has(field.name)),
        mode,
        values,
      );
      if (issues.length > 0) {
        errors.setAll(fieldErrors(issues), snapshot);
        return false;
      }
      try {
        await send(values);
        errors.setAll({ fields: {}, form: [] }, snapshot);
        return true;
      } catch (error) {
        if (handled?.(error) === true) return false;
        errors.setAll(fieldErrors(error), snapshot);
        return false;
      }
    },
    [errors, fields, form],
  );

  const check = useCallback(
    (fieldName: string) => {
      const mode = lastMode.current;
      const field = byName.get(fieldName);
      if (mode === null || field === undefined) return;
      const snapshot = form.state.values;
      const issues = fieldIssues(field, mode, toRequestValues([field], snapshot));
      errors.setWithin(`values.${fieldName}`, fieldErrors(issues), snapshot);
    },
    [byName, errors, form],
  );

  const reset = useCallback(
    (values: Values) => {
      const next = toFormValues(fields, values);
      setDefaults(next);
      form.reset(next);
      errors.setAll({ fields: {}, form: [] }, {});
    },
    [errors, fields, form],
  );

  const values = useCallback(() => toRequestValues(fields, form.state.values), [fields, form]);

  return { form, fields, errors, dirty, submit, check, reset, values, setWithheld };
}

export const GeneratedFormContext = createContext<GeneratedForm | null>(null);

export function useGeneratedFormContext(): GeneratedForm {
  const context = useContext(GeneratedFormContext);
  if (context === null) throw new Error("A field of a generated form is outside its form");
  return context;
}
