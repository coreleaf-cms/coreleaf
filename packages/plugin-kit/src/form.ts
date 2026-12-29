import { HONEYPOT_CLASS } from "@coreleaf/render";
import { h, type VNode } from "preact";
import { z } from "zod";
import type { PluginContext } from "./plugin.ts";

/** A public form's body limit unless it declares less (ADR 0040). */
export const FORM_MAX_BYTES = 64 * 1024;
export const FORM_MAX_BYTES_LIMIT = 256 * 1024;
/** Submissions per address and form in a window, unless it declares otherwise. */
export const FORM_RATE_LIMIT = { max: 5, windowMs: 60_000 } as const;
/**
 * The honeypot field the core checks (ADR 0040): hidden from people, filled
 * by bots. A submission with it filled is answered as a success and dropped.
 */
export const HONEYPOT_FIELD = "cms_website";

/** At most this many fields in a form whose fields come from data (ADR 0040). */
export const FORM_MAX_FIELDS = 50;
/** At most this many characters in each value sent to a form whose fields come from data. */
export const FORM_MAX_VALUE_LENGTH = 10_000;

/**
 * What a form whose fields come from data gives for one submission (ADR
 * 0040): the stored form's schema, an object of at most `FORM_MAX_FIELDS`
 * fields, and its fields' labels by name, which the core's error page shows.
 */
export interface PluginFormFields<F = unknown> {
  readonly schema: z.ZodObject & z.ZodType<F>;
  readonly labels?: Readonly<Record<string, string>>;
  /**
   * What an accepted submission of this form is answered, which the core
   * gives as well to one the honeypot or the antispam drops, so a bot
   * learns nothing from the answer. The handler answers the same.
   */
  readonly accepted?: PluginFormAnswer;
}

/**
 * The fields of a form whose definition is the plugin's data (ADR 0040),
 * read for each submission: `null` when it names no form that takes
 * submissions (missing, deleted or turned off), which answers the same 404
 * as an unknown form. It runs only after the core's checks of origin, rate
 * and size, with the hooks' timeout; a throw answers 500 and counts toward
 * the plugin's circuit breaker. Every value sent is at most
 * `FORM_MAX_VALUE_LENGTH` characters, checked before it runs.
 */
export type PluginFormFieldsOf<F = unknown> = (
  submission: { readonly fields: Readonly<Record<string, unknown>>; readonly signal: AbortSignal },
  context: PluginContext,
) => PluginFormFields<F> | null | Promise<PluginFormFields<F> | null>;

/** A submission the core accepted: its fields checked by the form's schema. */
export interface PluginFormSubmission<F = unknown> {
  readonly fields: F;
  /** The signed-in user who sent it, or `null` for a visitor. */
  readonly user: { readonly id: string; readonly role: string } | null;
}

/**
 * What a form answers. A request that asks for JSON gets `body` (or a 204);
 * a plain HTML form gets a 303 to `redirect`, or back to the page it came
 * from (post/redirect/get).
 */
export interface PluginFormAnswer {
  readonly body?: unknown;
  /** The success page: a path on this site, such as `/thanks`. */
  readonly redirect?: string;
  /**
   * An id added to the address a plain form goes to, such as
   * `form-sent`: the page shows its success message with `:target`,
   * without a script and without another copy of the page in the cache.
   */
  readonly fragment?: string;
}

/** A fragment: an id of letters, digits and `-`, at most 100. */
export const FORM_FRAGMENT = /^[A-Za-z][A-Za-z0-9-]{0,99}$/;

/**
 * A public form (ADR 0040), served at
 * `POST /api/forms/<package name>/<name>`, for visitors. Needs
 * `forms:public`. The core checks that it comes from the site, its rate per
 * address, its size, the honeypot and the antispam of running plugins, then
 * its fields against `fields`.
 */
export interface PluginForm<F = unknown> {
  readonly name: string;
  readonly summary: string;
  /**
   * Checks the fields, as strings from an HTML form or values from JSON: a
   * schema, or a function that reads the form's schema from the plugin's
   * data for each submission.
   */
  readonly fields: z.ZodType<F> | PluginFormFieldsOf<F>;
  /** The fields' labels by name, for the core's error page; a function's form gives its own. */
  readonly labels?: Readonly<Record<string, string>>;
  /** 64 KB by default, at most 256 KB. */
  readonly maxBytes?: number;
  /** Submissions per address in a window: 5 a minute by default. Counted per process. */
  readonly rateLimit?: { readonly max: number; readonly windowMs: number };
  handler(
    submission: PluginFormSubmission<F>,
    context: PluginContext,
  ): PluginFormAnswer | undefined | Promise<PluginFormAnswer | undefined>;
}

/**
 * The antispam hook (ADR 0040): run before the handler of every public form
 * while the plugin runs. `true` means spam: the submission is answered as a
 * success and dropped. A failure or a timeout lets the submission through.
 */
export type PluginAntispam = (
  submission: { readonly plugin: string; readonly form: string; readonly fields: unknown },
  context: PluginContext,
) => boolean | Promise<boolean>;

export const PluginFormSchema = z.strictObject({
  name: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use kebab-case, such as contact or newsletter-signup")
    .max(60),
  summary: z.string().min(1).max(200),
  fields: z.custom<z.ZodType | PluginFormFieldsOf>(
    (value) => value instanceof z.ZodType || typeof value === "function",
    { message: "Expected a Zod schema, or a function that gives the stored form's schema" },
  ),
  labels: z.record(z.string(), z.string().min(1).max(200)).optional(),
  maxBytes: z.int().min(1).max(FORM_MAX_BYTES_LIMIT).optional(),
  rateLimit: z
    .strictObject({ max: z.int().min(1).max(1000), windowMs: z.int().min(1000).max(86_400_000) })
    .optional(),
  handler: z.custom<PluginForm["handler"]>((value) => typeof value === "function", {
    message: "Expected a function",
  }),
});

export const PluginFormsSchema = z
  .array(PluginFormSchema)
  .max(32)
  .refine((list) => new Set(list.map((form) => form.name)).size === list.length, {
    message: "A form name is declared twice",
  });

/** Declares a form, keeping its fields' type for the handler. */
export function pluginForm<F>(form: PluginForm<F>): PluginForm<F> {
  return Object.freeze({ ...form });
}

/**
 * The honeypot field, for a form's render (ADR 0040): an input people do not
 * see or reach (off screen, out of the tab order, hidden from assistive
 * technology, no autofill), named `HONEYPOT_FIELD`.
 */
export function HoneypotField(): VNode {
  return h(
    "div",
    {
      "aria-hidden": "true",
      class: HONEYPOT_CLASS,
    },
    h("label", null, "Leave this field empty", [
      h("input", {
        type: "text",
        name: HONEYPOT_FIELD,
        tabIndex: -1,
        autocomplete: "off",
        value: "",
      }),
    ]),
  );
}
