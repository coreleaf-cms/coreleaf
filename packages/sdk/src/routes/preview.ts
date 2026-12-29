import { PreviewEntryInputSchema } from "@coreleaf/schema";
import { defineRoute, form } from "../route.ts";
import { EntryParamsSchema } from "./entries.ts";

/**
 * The preview of a saved entry with the entry form's unsaved values (ADR
 * 0027). The admin submits a form to a named tab, so the browser sends the
 * session and the origin; the answer is the page, `text/html`, never cached.
 */
/** The form field that holds the JSON of a preview's body. */
export const PREVIEW_FORM_FIELD = "entry";

export const preview = {
  entry: defineRoute({
    method: "POST",
    path: "/api/preview/collections/:collection/entries/:id",
    summary:
      "Render a saved entry's page with unsaved values, in draft mode; 404 without access to the entry",
    params: EntryParamsSchema,
    body: form(PREVIEW_FORM_FIELD, PreviewEntryInputSchema),
    response: {
      kind: "file",
      description: "The entry's page, text/html, with the core's preview bar",
    },
  }),
};
