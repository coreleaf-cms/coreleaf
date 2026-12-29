// Names the server code and the island share: no imports, so the island's
// build never pulls the schema (and Zod) in with them.

/** The name of the consent box in a submission. */
export const CONSENT_FIELD = "consent";

/** Where the forms are sent: the plugin's one public form (ADR 0040). */
export const SUBMIT_PATH = "/api/forms/@coreleaf/plugin-forms/submit";

/**
 * The name of a form's showing on a page, from 1: the same form may show
 * twice (in the content and in the footer), and its ids must not repeat.
 */
export const APPEARANCE_FIELD = "_appearance";

/** The base of a form's ids on the page: the first showing keeps the plain one. */
export const formBase = (form: string, appearance = 1): string =>
  appearance > 1 ? `cms-form-${form}-${appearance}` : `cms-form-${form}`;

/** The id of a form's success message: a plain form comes back to it (`#…`, shown by `:target`). */
export const sentId = (form: string, appearance = 1): string =>
  `${formBase(form, appearance)}-sent`;

/** The island's name (ADR 0029): the form, enhanced to send without leaving the page. */
export const FORM_ISLAND = "forms-form";
