import { z } from "zod";

/**
 * A term as a page shows it (phase 3 task 4): what a theme needs to name it
 * and link to its page. `route` is `null` when the term has no page (a
 * taxonomy with `routing: false`, or a path taken by something else).
 */
export const PublicTermSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  route: z.strictObject({ path: z.string().startsWith("/") }).nullable(),
});

export type PublicTerm = z.infer<typeof PublicTermSchema>;
