import { describe, expect, it } from "vitest";
import { ApiError } from "./client.ts";
import { ErrorBodySchema } from "./errors.ts";
import { fieldErrors } from "./fields.ts";

const validation = (
  issues: {
    path: (string | number)[];
    message: string;
    code: string;
    params?: Record<string, unknown>;
  }[],
) => new ApiError(400, "validation", "Invalid input", { issues });

describe("fieldErrors", () => {
  it("puts the issues of the body on its fields, by dotted path, with their codes", () => {
    const error = validation([
      { path: ["body", "values", "title"], message: "Required", code: "required" },
      {
        path: ["body", "values", "gallery", 0, "alt"],
        message: "Too long",
        code: "too_big",
        params: { maximum: 120, origin: "string" },
      },
      { path: ["body", "values", "title"], message: "Too short", code: "too_small" },
    ]);
    expect(fieldErrors(error)).toEqual({
      fields: {
        "values.title": [
          { code: "required", message: "Required" },
          { code: "too_small", message: "Too short" },
        ],
        "values.gallery.0.alt": [
          { code: "too_big", message: "Too long", params: { maximum: 120, origin: "string" } },
        ],
      },
      form: [],
    });
  });

  it("puts issues of other parts of the request, and of the whole body, on the form", () => {
    const error = validation([
      { path: ["query", "limit"], message: "Too big", code: "too_big" },
      { path: ["header", "content-type"], message: "Send the file's type", code: "invalid" },
      { path: ["body"], message: "The body is not valid JSON", code: "invalid" },
    ]);
    expect(fieldErrors(error).form.map((issue) => issue.message)).toEqual([
      "Too big",
      "Send the file's type",
      "The body is not valid JSON",
    ]);
    expect(fieldErrors(error).fields).toEqual({});
  });

  it("puts errors without issues on the form, with the error's code", () => {
    expect(fieldErrors(new ApiError(409, "conflict", "The entry changed"))).toEqual({
      fields: {},
      form: [{ code: "conflict", message: "The entry changed" }],
    });
    const tooLarge = new ApiError(413, "payload_too_large", "The request body is too large", {
      details: { maxBytes: 2_097_152 },
    });
    expect(fieldErrors(tooLarge).form).toEqual([
      {
        code: "payload_too_large",
        message: "The request body is too large",
        params: { maxBytes: 2_097_152 },
      },
    ]);
    expect(fieldErrors(new Error("Offline")).form).toEqual([
      { code: "unknown", message: "Offline" },
    ]);
    expect(fieldErrors("odd").form).toEqual([{ code: "unknown", message: "odd" }]);
  });

  it("maps a form's own issues like the server's", () => {
    const issues = [
      {
        path: ["body", "values", "price"],
        message: "Bad",
        code: "decimal",
        params: { decimals: 2 },
      },
    ];
    expect(fieldErrors(issues)).toEqual(fieldErrors(validation(issues)));
  });

  it("reads an issue without a code, from an older server, as invalid", () => {
    const body = ErrorBodySchema.parse({
      error: {
        code: "validation",
        message: "Invalid",
        issues: [{ path: ["body", "x"], message: "Bad" }],
      },
    });
    expect(body.error.issues).toEqual([{ path: ["body", "x"], message: "Bad", code: "invalid" }]);
  });
});
