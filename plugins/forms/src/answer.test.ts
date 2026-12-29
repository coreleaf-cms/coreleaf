import { HoneypotField } from "@coreleaf/plugin-kit";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { outcomeOf } from "./answer.ts";
import type { FormDefinition } from "./definition.ts";
import { Honeypot } from "./honeypot.ts";
import { ALL_STRINGS, stringsFor } from "./strings.ts";
import { FormView, NO_STATE } from "./view.ts";

const definition: FormDefinition = {
  title: "Contact",
  enabled: true,
  fields: [
    { id: "name", type: "text", label: "Name", required: true, maxLength: 20 },
    { id: "email", type: "email", label: "Email", required: false, maxLength: 254 },
    {
      id: "topic",
      type: "select",
      label: "Topic",
      required: false,
      options: [{ value: "sales", label: "Sales" }],
    },
    { id: "ok", type: "checkbox", label: "Ok", required: true },
  ],
  consent: { text: "I agree" },
  successMessage: "Thanks",
  successEntry: null,
  notify: [],
  replyTo: null,
};
const en = stringsFor("en");
const issue = (name: string, code: string) => ({ path: ["body", name], code, message: "…" });
const refused = (...issues: unknown[]) => ({ error: { code: "validation", issues } });

describe("the island's reading of an answer (ADR 0040)", () => {
  it("is sent with the form's message, or its page when that is on the site", () => {
    expect(outcomeOf(200, { message: "Thanks" }, definition, en)).toEqual({
      kind: "sent",
      redirect: null,
    });
    expect(outcomeOf(200, { redirect: "/thanks" }, definition, en)).toEqual({
      kind: "sent",
      redirect: "/thanks",
    });
    // Never off the site, whatever the answer says.
    for (const redirect of [
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example",
      "javascript:x",
    ]) {
      expect(outcomeOf(200, { redirect }, definition, en)).toEqual({
        kind: "sent",
        redirect: null,
      });
    }
    expect(outcomeOf(204, null, definition, en)).toEqual({ kind: "sent", redirect: null });
  });

  it("says what is wrong by field, in the site's language, from the server's issue codes", () => {
    const outcome = outcomeOf(
      400,
      refused(
        issue("name", "too_big"),
        issue("email", "invalid_format"),
        issue("topic", "invalid_value"),
        issue("ok", "invalid_value"),
        issue("consent", "invalid_value"),
        issue("name", "invalid_type"),
      ),
      definition,
      en,
    );
    expect(outcome).toEqual({
      kind: "invalid",
      problems: {
        name: "At most 20 characters.",
        email: en.email,
        topic: en.option,
        ok: en.check,
        consent: en.consent,
      },
    });
    const es = stringsFor("es-AR");
    expect(outcomeOf(400, refused(issue("name", "invalid_type")), definition, es)).toEqual({
      kind: "invalid",
      problems: { name: "Rellena este campo." },
    });
  });

  it("falls back to one notice when no issue names a field of the form", () => {
    expect(outcomeOf(400, refused(issue("other", "invalid_type")), definition, en)).toEqual({
      kind: "failed",
      message: en.failed,
    });
    expect(outcomeOf(429, null, definition, en)).toEqual({ kind: "failed", message: en.tooMany });
    expect(outcomeOf(413, null, definition, en)).toEqual({ kind: "failed", message: en.tooLarge });
    expect(outcomeOf(404, null, definition, en)).toEqual({ kind: "failed", message: en.gone });
    expect(outcomeOf(500, "<html>", definition, en)).toEqual({
      kind: "failed",
      message: en.failed,
    });
    // Not answered at all: offline.
    expect(outcomeOf(0, null, definition, en)).toEqual({ kind: "failed", message: en.failed });
  });

  it("has the same words in every language, and {max} wherever English has it", () => {
    const keys = Object.keys(ALL_STRINGS["en"] ?? {}).sort();
    for (const [language, strings] of Object.entries(ALL_STRINGS)) {
      expect(Object.keys(strings).sort(), language).toEqual(keys);
      expect(strings.tooLong, language).toContain("{max}");
    }
  });
});

describe("the form's view", () => {
  it("draws the core's honeypot exactly as the kit does, with no kit in the browser's bundle", () => {
    expect(renderToString(Honeypot())).toBe(renderToString(HoneypotField()));
  });

  it("ties each problem to its control, and marks the form sent or busy", () => {
    const html = renderToString(
      FormView({
        id: "f",
        definition: {
          ...definition,
          fields: [
            { ...definition.fields[0], help: "As you like" } as FormDefinition["fields"][number],
          ],
        },
        strings: en,
        state: {
          ...NO_STATE,
          problems: { name: "Fill <this> in.", consent: "Check" },
          alert: "Fix",
        },
      }) as never,
    );
    expect(html).toContain(
      `aria-describedby="cms-form-f-name-help cms-form-f-name-problem" aria-invalid="true"`,
    );
    expect(html).toContain(
      `<p id="cms-form-f-name-problem" class="cms-form-problem">Fill &lt;this> in.</p>`,
    );
    expect(html).toContain(`aria-describedby="cms-form-f-consent-problem" aria-invalid="true"`);
    expect(html).toContain(`role="alert"`);
    const busy = renderToString(
      FormView({
        id: "f",
        definition,
        strings: en,
        state: { ...NO_STATE, sending: true },
      }) as never,
    );
    expect(busy).toContain(`aria-busy="true"`);
    expect(busy).toContain(`<button type="submit" disabled>Sending…</button>`);
    const sent = renderToString(
      FormView({ id: "f", definition, strings: en, state: { ...NO_STATE, sent: true } }) as never,
    );
    expect(sent).toContain("data-sent");
  });

  it("is, with no state, what the server drew: no problem, no alert, no busy mark", () => {
    const html = renderToString(FormView({ id: "f", definition, strings: en }) as never);
    expect(html).not.toMatch(
      /aria-invalid|role="alert"|aria-busy|data-sent|data-enhanced|disabled/,
    );
  });
});
