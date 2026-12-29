// What the island makes of the server's answer to a submission (ADR 0040):
// the accepted one's message or page, or what is wrong, by field, in the
// site's language. Plain functions with no imports but types: the island
// bundles them, and the tests run them in Node.
import type { FormDefinition } from "./definition.ts";
import { CONSENT_FIELD } from "./names.ts";
import type { FormStrings } from "./strings.ts";

export type Outcome =
  /** Accepted: go to the success page, or show the form's message. */
  | { readonly kind: "sent"; readonly redirect: string | null }
  /** Refused by its values: a message by field id (the consent's is `consent`). */
  | { readonly kind: "invalid"; readonly problems: Readonly<Record<string, string>> }
  /** Refused as a whole, or not answered: one message for the form. */
  | { readonly kind: "failed"; readonly message: string };

interface Issue {
  readonly path?: readonly unknown[];
  readonly code?: unknown;
}

/** A site path only: the island never follows an answer off the site. */
const SITE_PATH = /^\/(?![/\\])/;

export function outcomeOf(
  status: number,
  body: unknown,
  definition: FormDefinition,
  strings: FormStrings,
): Outcome {
  if (status >= 200 && status < 300) {
    const redirect =
      typeof body === "object" && body !== null && "redirect" in body
        ? (body as { redirect?: unknown }).redirect
        : undefined;
    return {
      kind: "sent",
      redirect: typeof redirect === "string" && SITE_PATH.test(redirect) ? redirect : null,
    };
  }
  if (status === 400) {
    const issues =
      typeof body === "object" && body !== null && "error" in body
        ? (body as { error?: { issues?: unknown } }).error?.issues
        : undefined;
    const problems: Record<string, string> = {};
    for (const issue of Array.isArray(issues) ? (issues as Issue[]) : []) {
      const name = issue.path?.[1];
      if (typeof name !== "string" || name in problems) continue;
      const text = problemText(name, String(issue.code ?? ""), definition, strings);
      if (text !== null) problems[name] = text;
    }
    if (Object.keys(problems).length > 0) return { kind: "invalid", problems };
  }
  const message =
    status === 429
      ? strings.tooMany
      : status === 413
        ? strings.tooLarge
        : status === 404
          ? strings.gone
          : strings.failed;
  return { kind: "failed", message };
}

function problemText(
  name: string,
  code: string,
  definition: FormDefinition,
  strings: FormStrings,
): string | null {
  if (name === CONSENT_FIELD && definition.consent !== null) return strings.consent;
  const field = definition.fields.find((f) => f.id === name);
  if (field === undefined) return null;
  if (code === "too_big" && "maxLength" in field) {
    return strings.tooLong.replace("{max}", String(field.maxLength));
  }
  if (code === "invalid_type" || code === "too_small") {
    return field.type === "checkbox"
      ? strings.check
      : field.type === "select"
        ? strings.option
        : strings.missing;
  }
  if (code === "invalid_format" && field.type === "email") return strings.email;
  if (code === "invalid_value") {
    return field.type === "checkbox"
      ? strings.check
      : field.type === "select"
        ? strings.option
        : strings.invalid;
  }
  return strings.invalid;
}
