// The form's island (ADR 0029): built by Vite into dist/client/form.js, with
// Preact from the page's import map. Without it the form is a plain one (a
// 303 back to the page); with it, a submission is sent with fetch, what the
// server refuses shows beside each field, and the focus goes where the
// visitor needs it: the first problem, the notice, or the success message.
import { type ComponentChild, h } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { outcomeOf } from "../answer.ts";
import { formBase, sentId } from "../names.ts";
import { type FormState, FormView, type FormViewProps, NO_STATE } from "../view.ts";

export default function FormIsland(props: FormViewProps): ComponentChild {
  const [state, setState] = useState<FormState>(NO_STATE);
  const sending = useRef(false);
  const [enhanced, setEnhanced] = useState(false);
  useEffect(() => setEnhanced(true), []);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (sending.current) return;
    const form = event.currentTarget as HTMLFormElement;
    sending.current = true;
    setState({ ...NO_STATE, sending: true });
    let status = 0;
    let body: unknown = null;
    try {
      const res = await fetch(form.action, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: encoded(form),
        credentials: "same-origin",
      });
      status = res.status;
      body = await res.json().catch(() => null);
    } catch {
      // Not answered: offline, or the server is down.
    } finally {
      sending.current = false;
    }
    const outcome = outcomeOf(status, body, props.definition, props.strings);
    if (outcome.kind === "sent") {
      if (outcome.redirect !== null) {
        window.location.assign(outcome.redirect);
        return;
      }
      form.reset();
      setState({ ...NO_STATE, sent: true });
      focusLater(sentId(props.id, props.appearance));
      return;
    }
    if (outcome.kind === "invalid") {
      setState({ ...NO_STATE, problems: outcome.problems, alert: props.strings.fix });
      // The first field the server refused, in the form's order.
      const first = [...props.definition.fields.map((f) => f.id), "consent"].find(
        (name) => outcome.problems[name] !== undefined,
      );
      const base = formBase(props.id, props.appearance);
      focusLater(first === undefined ? `${base}-alert` : `${base}-${first}`);
      return;
    }
    setState({ ...NO_STATE, alert: outcome.message });
    focusLater(`${formBase(props.id, props.appearance)}-alert`);
  }

  return h(FormView, {
    ...props,
    state: { ...state, enhanced },
    onSubmit: (event) => void submit(event),
  });
}

/** The form's values as a plain form sends them: its fields have no files. */
function encoded(form: HTMLFormElement): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string") params.append(name, value);
  }
  return params;
}

/** Focuses an element once Preact has rendered it. */
function focusLater(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}
