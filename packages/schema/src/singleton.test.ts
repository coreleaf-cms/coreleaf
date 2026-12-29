import { describe, expect, it } from "vitest";
import { type SingletonInput, SingletonSchema, singletonToSchema } from "./singleton.ts";

const contact = {
  slug: "contact-info",
  label: "Contact information",
  description: "Shown in the footer and on the contact page",
  fields: [
    { name: "email", label: "Email", type: "text", required: true },
    { name: "openingHours", label: "Opening hours", type: "text" },
    {
      name: "social",
      label: "Social links",
      type: "group",
      multiple: true,
      fields: [
        { name: "network", label: "Network", type: "text", required: true },
        { name: "url", label: "URL", type: "text", required: true },
      ],
    },
  ],
} satisfies SingletonInput;

describe("SingletonSchema", () => {
  it("accepts a singleton", () => {
    expect(SingletonSchema.safeParse(contact).error?.issues).toBeUndefined();
  });

  it.each([
    ["labels instead of label", { ...contact, label: undefined, labels: { singular: "a" } }],
    ["empty label", { ...contact, label: "" }],
    ["routing", { ...contact, routing: { pattern: "/:slug" } }],
    ["supports", { ...contact, supports: {} }],
    ["invalid slug", { ...contact, slug: "Contact" }],
    [
      "duplicate fields",
      {
        ...contact,
        fields: [
          { name: "a", label: "A", type: "text" },
          { name: "a", label: "B", type: "text" },
        ],
      },
    ],
    ["reserved field name", { ...contact, fields: [{ name: "locale", label: "L", type: "text" }] }],
  ])("rejects: %s", (_label, input) => {
    expect(SingletonSchema.safeParse(input).success).toBe(false);
  });
});

describe("singletonToSchema", () => {
  const schema = singletonToSchema(contact);

  it("validates singleton data and enforces required fields", () => {
    const data = {
      email: "hello@example.com",
      social: [{ network: "Instagram", url: "https://instagram.com/x" }],
    };
    expect(schema.safeParse(data).error?.issues).toBeUndefined();
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ email: "x", social: [{ network: "x" }] }).success).toBe(false);
  });
});
