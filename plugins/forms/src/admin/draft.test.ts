import { catalogProblems } from "@coreleaf/admin-ui";
import { describe, expect, it } from "vitest";
import { FormDefinitionSchema, MAX_FIELDS } from "../definition.ts";
import {
  checkDraft,
  emptyDraft,
  fieldIdFrom,
  LIMITS,
  newField,
  type Submission,
  serverProblems,
  submissionColumns,
  toDefinition,
  toDraft,
  withLabel,
  withType,
} from "./draft.ts";
import { texts } from "./texts.ts";

const contact = FormDefinitionSchema.parse({
  title: "Contact",
  fields: [
    { id: "name", type: "text", label: "Name", required: true, maxLength: 40 },
    { id: "email", type: "email", label: "Email", help: "We answer here" },
    {
      id: "topic",
      type: "select",
      label: "Topic",
      options: [
        { value: "sales", label: "Sales" },
        { value: "support", label: "Support" },
      ],
    },
    { id: "news", type: "checkbox", label: "News" },
  ],
  consent: { text: "I agree" },
  successMessage: "Thanks",
  notify: ["owner@example.com", "sales@example.com"],
  replyTo: "email",
});

describe("the form editor's draft", () => {
  it("goes back to the same definition, which the schema takes", () => {
    const definition = toDefinition(toDraft(contact));
    expect(FormDefinitionSchema.parse(definition)).toEqual(contact);
  });

  it("takes the addresses one per line, and the Reply-To from an email field that stays", () => {
    const draft = toDraft(contact);
    expect(draft.notify).toBe("owner@example.com\nsales@example.com");
    const email = draft.fields.find((field) => field.id === "email");
    expect(draft.replyTo).toBe(email?.key);
    // Renamed, it is still the one chosen; a field that is no longer an email is not.
    const renamed = {
      ...draft,
      notify: "  a@example.com \n\n b@example.com",
      fields: draft.fields.map((field) => (field === email ? { ...field, id: "mail" } : field)),
    };
    expect(toDefinition(renamed)).toMatchObject({
      notify: ["a@example.com", "b@example.com"],
      replyTo: "mail",
    });
    const retyped = {
      ...draft,
      fields: draft.fields.map((field) => (field === email ? withType(field, "text") : field)),
    };
    expect(toDefinition(retyped)).toMatchObject({ replyTo: null });
    const many = Array.from({ length: 11 }, (_, i) => `a${i}@example.com`).join("\n");
    expect(checkDraft({ ...draft, notify: many })["notify"]).toEqual({
      text: "tooManyAddresses",
      max: 10,
    });
    expect(checkDraft({ ...draft, notify: "a@example.com\nA@example.com" })["notify"]).toEqual({
      text: "duplicateAddress",
    });
    expect(checkDraft({ ...draft, notify: "not an address" })["notify"]).toEqual({
      text: "badAddress",
    });
    expect(serverProblems({ error: { issues: [{ path: ["body", "notify", 1] }] } }, draft)).toEqual(
      { notify: { text: "checkValue" } },
    );
  });

  it("keeps the definition's bounds", () => {
    expect(LIMITS.fields).toBe(MAX_FIELDS);
    // The longest value the schema takes is the editor's.
    const withMax = (maxLength: number) =>
      FormDefinitionSchema.safeParse({
        ...contact,
        replyTo: null,
        fields: [{ id: "note", type: "textarea", label: "Note", maxLength }],
      }).success;
    expect([withMax(LIMITS.value), withMax(LIMITS.value + 1)]).toEqual([true, false]);
  });

  it("names a field from its label, until the admin writes a name", () => {
    expect(fieldIdFrom("Teléfono móvil", new Set())).toBe("telefono_movil");
    expect(fieldIdFrom("Email", new Set(["email"]))).toBe("email_2");
    expect(fieldIdFrom("Consent", new Set())).toBe("consent_2");
    expect(fieldIdFrom("123 ¿?", new Set())).toBe("field");
    const field = newField("text", new Set());
    const named = withLabel(field, "Full name", [field]);
    expect(named.id).toBe("full_name");
    expect(withLabel({ ...named, idEdited: true }, "Other", [named]).id).toBe("full_name");
  });

  it("changes what a field needs with its type", () => {
    const text = newField("text", new Set());
    const select = withType(text, "select");
    expect([select.maxLength, select.options.length]).toEqual(["", 1]);
    expect(withType(select, "email")).toMatchObject({ maxLength: "254", options: [] });
  });

  it("finds what the schema refuses before sending, at the value's place", () => {
    const draft = toDraft(contact);
    const [name, email, topic] = draft.fields;
    if (name === undefined || email === undefined || topic === undefined) throw new Error();
    email.id = "name";
    name.maxLength = "0";
    topic.options.push({ key: "o3", value: "sales", label: "" });
    draft.consentText = " ";
    draft.successMessage = "";
    expect(checkDraft(draft)).toEqual({
      [`${name.key}.maxLength`]: { text: "outOfRange", max: LIMITS.value },
      [`${email.key}.id`]: { text: "duplicateId" },
      [`${topic.key}.o3.value`]: { text: "duplicateOption" },
      [`${topic.key}.o3.label`]: { text: "required" },
      consentText: { text: "required" },
      successMessage: { text: "required" },
    });
    expect(checkDraft(toDraft(contact))).toEqual({});
    // A new form: its title, its first field's label and its message are to fill in.
    const empty = emptyDraft();
    expect(checkDraft(empty)).toEqual({
      title: { text: "required" },
      [`${empty.fields[0]?.key}.label`]: { text: "required" },
      successMessage: { text: "required" },
    });
  });

  it("puts the server's issues where the editor shows them", () => {
    const draft = toDraft(contact);
    const body = {
      error: {
        code: "validation",
        issues: [
          { path: ["body", "definition", "fields", 2, "options", 1, "label"], message: "x" },
          { path: ["body", "definition", "title"], message: "x" },
          { path: ["body", "consent", "text"], message: "x" },
          { path: ["body", "expectedVersion"], message: "x" },
        ],
      },
    };
    const topic = draft.fields[2];
    expect(serverProblems(body, draft)).toEqual({
      [`${topic?.key}.${topic?.options[1]?.key}.label`]: { text: "checkValue" },
      title: { text: "checkValue" },
      consentText: { text: "checkValue" },
      form: { text: "checkValue" },
    });
  });

  it("shows every field the submissions read have, in the newest one's order", () => {
    const sent = (fields: [string, string][]): Submission => ({
      id: fields.join(),
      form: "f",
      at: "2026-12-20T10:00:00.000Z",
      data: {},
      fields: fields.map(([id, label]) => ({ id, label, type: "text" })),
      consent: null,
    });
    expect(
      submissionColumns([
        sent([
          ["name", "Name"],
          ["phone", "Phone"],
        ]),
        sent([
          ["name", "Old name"],
          ["fax", "Fax"],
        ]),
      ]).map((column) => column.label),
    ).toEqual(["Name", "Phone", "Fax"]);
  });
});

describe("the plugin's admin texts", () => {
  it("has the same keys and parameters in Spanish as in English", () => {
    expect(catalogProblems(texts.catalogs.en, texts.catalogs.es ?? {})).toEqual([]);
  });
});
