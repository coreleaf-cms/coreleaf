import { z } from "zod";
import { isReservedPath } from "./entry.ts";
import { isSafeHref } from "./link.ts";

/**
 * Plugins' redirect rules (`redirects`, ADR 0038): an exact path, or a
 * prefix with the paths under it, to a destination, with 301 or 302. Applied
 * after the site's routes and its slug history. The destination is stored
 * as written: never built from the request's query string.
 */

/** Rules a plugin may keep. */
export const REDIRECTS_PER_PLUGIN = 10_000;

/** A path as a URL's `pathname` gives it: printable ASCII, percent-encoded otherwise. */
const PATH = /^\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@%]+(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@%]+)*)?$/;

const RedirectSourceSchema = z
  .string()
  .max(2048)
  .superRefine((source, ctx) => {
    if (!PATH.test(source)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Use a path such as /old-page: no query, fragment, trailing slash or empty segment",
      });
      return;
    }
    if (source.split("/").some((segment) => segment === "." || segment === "..")) {
      ctx.addIssue({ code: "custom", message: "Remove the . and .. segments" });
    } else if (source === "/") {
      ctx.addIssue({ code: "custom", message: "The front page cannot be redirected" });
    } else if (isReservedPath(source)) {
      ctx.addIssue({
        code: "custom",
        message: `"${source}" is under /${source.split("/")[1]}, which is the CMS's own`,
      });
    }
  });

const RedirectDestinationSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (destination) =>
      isSafeHref(destination) &&
      ((destination.startsWith("/") && !destination.startsWith("//")) ||
        /^https?:\/\//i.test(destination)),
    { message: "Use a path of the site or an http(s) URL" },
  );

export const RedirectMatchSchema = z.enum(["exact", "prefix"]);

export const RedirectRuleInputSchema = z
  .strictObject({
    source: RedirectSourceSchema,
    /** `prefix` also takes the paths under the source, keeping the rest of the path. */
    match: RedirectMatchSchema.default("exact"),
    destination: RedirectDestinationSchema,
    status: z.union([z.literal(301), z.literal(302)]).default(301),
  })
  .superRefine((rule, ctx) => {
    if (rule.match === "prefix" && /[?#]/.test(rule.destination)) {
      ctx.addIssue({
        code: "custom",
        path: ["destination"],
        message: "A prefix's destination takes the rest of the path: it has no query or fragment",
      });
    }
    if (rule.destination === rule.source) {
      ctx.addIssue({ code: "custom", path: ["destination"], message: "It redirects to itself" });
    }
  });

/** A rule as its plugin reads it, with `shadowed` when a live page holds its source now. */
export const RedirectRuleSchema = z.strictObject({
  id: z.string(),
  source: z.string(),
  match: RedirectMatchSchema,
  destination: z.string(),
  status: z.union([z.literal(301), z.literal(302)]),
  shadowed: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type RedirectRuleInput = z.input<typeof RedirectRuleInputSchema>;
export type RedirectRuleValues = z.output<typeof RedirectRuleInputSchema>;
export type RedirectRuleResponse = z.infer<typeof RedirectRuleSchema>;
