import { translator } from "@coreleaf/admin-ui";
import { ApiError, fieldErrors } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { issueText } from "./issues.ts";
import { coreMessages, loadCoreMessages } from "./messages.ts";

await loadCoreMessages("en");
await loadCoreMessages("es");

const english = translator(coreMessages, "en");
const spanish = translator(coreMessages, "es");
const number = (value: number) => new Intl.NumberFormat("en").format(value);
const text = (code: string, params?: Record<string, unknown>) =>
  issueText(english, { code, message: "never shown", ...(params && { params }) }, number);

describe("issue messages", () => {
  it("come from the code and its parameters, never from the message", () => {
    expect(text("required")).toBe("This field is required.");
    expect(text("too_small", { minimum: 8, origin: "string" })).toBe("Use at least 8 characters.");
    expect(text("too_big", { maximum: 1, origin: "string" })).toBe("Use at most 1 character.");
    expect(text("too_small", { minimum: 2, origin: "array" })).toBe("Add at least 2 items.");
    expect(text("too_big", { maximum: 1500, origin: "number" })).toBe("Use 1,500 or less.");
    expect(text("decimal", { decimals: 2 })).toBe("Use a number with up to 2 decimal places.");
    expect(text("invalid_format", { format: "date" })).toBe("Enter a date.");
    expect(text("slug_taken")).toBe("Another entry already uses this slug.");
    expect(text("something_new")).toBe("Something went wrong. Try again.");
    expect(text("payload_too_large", { maxBytes: 2 * 1024 * 1024 })).toBe(
      "This is too large to save: the server accepts up to 2 MB. Make the content shorter.",
    );
  });

  it("translate the server's issues and the form's own with the same table", () => {
    const issue = {
      path: ["body", "values", "price"],
      message: "Expected a decimal string with up to 2 decimal places",
      code: "decimal",
      params: { decimals: 2 },
    };
    const fromServer = fieldErrors(new ApiError(400, "validation", "Invalid", { issues: [issue] }));
    const fromForm = fieldErrors([issue]);
    const shown = (errors: typeof fromServer) =>
      (errors.fields["values.price"] ?? []).map((i) => issueText(spanish, i, number));
    expect(shown(fromServer)).toEqual(["Usa un número con 2 decimales como máximo."]);
    expect(shown(fromForm)).toEqual(shown(fromServer));
  });
});
