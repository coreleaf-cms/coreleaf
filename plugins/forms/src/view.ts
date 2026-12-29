import { type ComponentChild, h } from "preact";
import type { Field, FormDefinition } from "./definition.ts";
import { Honeypot } from "./honeypot.ts";
import { APPEARANCE_FIELD, CONSENT_FIELD, formBase, SUBMIT_PATH, sentId } from "./names.ts";
import type { FormStrings } from "./strings.ts";

export { SUBMIT_PATH, sentId };

export interface FormViewProps {
  readonly id: string;
  readonly definition: FormDefinition;
  readonly strings: FormStrings;
  /** Which showing of the form on the page, from 1 (ADR 0036, amended): its ids are unique. */
  readonly appearance?: number | undefined;
}

/** What the island adds once a submission is answered (ADR 0029); none on the server. */
export interface FormState {
  /** What is wrong, by field id. */
  readonly problems: Readonly<Record<string, string>>;
  /** What is wrong with the whole submission, or why it was not answered. */
  readonly alert: string | null;
  readonly sending: boolean;
  readonly sent: boolean;
  /** The island has hydrated: a submission goes through it. */
  readonly enhanced: boolean;
}

export const NO_STATE: FormState = {
  problems: {},
  alert: null,
  sending: false,
  sent: false,
  enhanced: false,
};

/**
 * A stored form, as the site shows it without a script (ADR 0036): each
 * field with its label and help tied to it, the browser's own checks
 * (`required`, `maxlength`, `type="email"`), the core's honeypot and, out of
 * sight until the form is sent, its success message. The server checks
 * everything again. Every text goes through Preact's escaping. The island
 * renders the same markup with its state: what the server refused, by field.
 */
export function FormView({
  id,
  definition,
  strings,
  appearance = 1,
  state = NO_STATE,
  onSubmit,
}: FormViewProps & {
  readonly state?: FormState;
  readonly onSubmit?: (event: SubmitEvent) => void;
}): ComponentChild {
  const base = formBase(id, appearance);
  const consentId = `${base}-${CONSENT_FIELD}`;
  const consentProblem = state.problems[CONSENT_FIELD];
  return h(
    "form",
    {
      class: "cms-form",
      method: "post",
      action: SUBMIT_PATH,
      "data-cms-form": id,
      ...(state.enhanced && { "data-enhanced": "" }),
      ...(state.sent && { "data-sent": "" }),
      ...(state.sending && { "aria-busy": "true" }),
      ...(onSubmit !== undefined && { onSubmit }),
    },
    h(
      "p",
      { id: sentId(id, appearance), class: "cms-form-sent", role: "status", tabIndex: -1 },
      definition.successMessage,
    ),
    state.alert === null
      ? null
      : h(
          "p",
          { id: `${base}-alert`, class: "cms-form-alert", role: "alert", tabIndex: -1 },
          state.alert,
        ),
    h("input", { type: "hidden", name: "form", value: id }),
    appearance > 1
      ? h("input", { type: "hidden", name: APPEARANCE_FIELD, value: String(appearance) })
      : null,
    ...definition.fields.map((field) =>
      FieldView({ base, field, strings, problem: state.problems[field.id] }),
    ),
    definition.consent === null
      ? null
      : h(
          "div",
          { class: "cms-form-field cms-form-check" },
          h("input", {
            type: "checkbox",
            id: consentId,
            name: CONSENT_FIELD,
            value: "on",
            required: true,
            ...invalid(consentId, consentProblem, []),
          }),
          h("label", { for: consentId }, definition.consent.text),
          problemView(consentId, consentProblem),
        ),
    Honeypot(),
    h(
      "button",
      { type: "submit", disabled: state.sending },
      state.sending ? strings.sending : (definition.submitLabel ?? strings.send),
    ),
  );
}

/** A control's ties to its help and its problem. */
function invalid(id: string, problem: string | undefined, described: readonly string[]) {
  const ids = [...described, ...(problem === undefined ? [] : [`${id}-problem`])];
  return {
    ...(ids.length > 0 && { "aria-describedby": ids.join(" ") }),
    ...(problem !== undefined && { "aria-invalid": "true" }),
  };
}

function problemView(id: string, problem: string | undefined): ComponentChild {
  return problem === undefined
    ? null
    : h("p", { id: `${id}-problem`, class: "cms-form-problem" }, problem);
}

function FieldView({
  base,
  field,
  strings,
  problem,
}: {
  base: string;
  field: Field;
  strings: FormStrings;
  problem: string | undefined;
}): ComponentChild {
  const id = `${base}-${field.id}`;
  const helpId = `${id}-help`;
  const label = h(
    "label",
    { for: id },
    field.label,
    field.required ? h("span", { class: "cms-form-required" }, ` (${strings.required})`) : null,
  );
  const help =
    field.help === undefined ? null : h("p", { id: helpId, class: "cms-form-help" }, field.help);
  const common = {
    id,
    name: field.id,
    required: field.required,
    ...invalid(id, problem, field.help === undefined ? [] : [helpId]),
  };
  const shown = problemView(id, problem);

  switch (field.type) {
    case "checkbox":
      return h(
        "div",
        { class: "cms-form-field cms-form-check" },
        h("input", { ...common, type: "checkbox", value: "on" }),
        label,
        help,
        shown,
      );
    case "select":
      return h(
        "div",
        { class: "cms-form-field" },
        label,
        h(
          "select",
          common,
          h("option", { value: "" }, strings.choose),
          ...field.options.map((option) => h("option", { value: option.value }, option.label)),
        ),
        help,
        shown,
      );
    case "textarea":
      return h(
        "div",
        { class: "cms-form-field" },
        label,
        h("textarea", { ...common, maxLength: field.maxLength, rows: 5 }),
        help,
        shown,
      );
    case "email":
    case "text":
      return h(
        "div",
        { class: "cms-form-field" },
        label,
        h("input", {
          ...common,
          type: field.type,
          maxLength: field.maxLength,
          autocomplete: field.type === "email" ? "email" : undefined,
        }),
        help,
        shown,
      );
  }
}
