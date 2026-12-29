// The message's text area and what is left of it: the island's view, drawn
// the same on the server (no script) and in the browser. Imports only
// Preact, so the island's bundle has no kit in it (ADR 0029).
import { type ComponentChild, h } from "preact";

/** The island's name: the plugin's namespace, then the island. */
export const COUNTER_ISLAND = "guestbook-counter";

export const MESSAGE_MAX = 500;

export interface CounterProps {
  readonly id: string;
  readonly label: string;
  /** "{count} characters left", in the site's language. */
  readonly left: string;
}

export function CounterView({
  id,
  label,
  left,
  length = 0,
  onInput,
}: CounterProps & {
  readonly length?: number;
  readonly onInput?: (event: Event) => void;
}): ComponentChild {
  const countId = `${id}-left`;
  return h(
    "div",
    { class: "guestbook-field" },
    h("label", { for: id }, label),
    h("textarea", {
      id,
      name: "message",
      required: true,
      maxLength: MESSAGE_MAX,
      rows: 4,
      "aria-describedby": countId,
      ...(onInput !== undefined && { onInput }),
    }),
    h(
      "p",
      { id: countId, class: "guestbook-left", "aria-live": "polite" },
      left.replace("{count}", String(MESSAGE_MAX - length)),
    ),
  );
}
