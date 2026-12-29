// The core's honeypot field (ADR 0040), as the island draws it again: the
// same markup as `HoneypotField` from `@coreleaf/plugin-kit`, written here so
// the browser's bundle has no kit (and no Zod) in it. A test compares the two.
import { h, type VNode } from "preact";

export function Honeypot(): VNode {
  return h(
    "div",
    { "aria-hidden": "true", class: "cms-honeypot" },
    h("label", null, "Leave this field empty", [
      h("input", {
        type: "text",
        name: "cms_website",
        tabIndex: -1,
        autocomplete: "off",
        value: "",
      }),
    ]),
  );
}
