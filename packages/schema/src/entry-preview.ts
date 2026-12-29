import { z } from "zod";
import { PublicMediaSchema } from "./public-media.ts";

/**
 * An entry's summary and image (ADR 0046), what the feed, the head of
 * public pages and templates show of it. Data, not presentation: the summary
 * is whole, and the image is the media with every variant; who shows them
 * shortens the one and picks a variant of the other.
 */
export const EntryPreviewSchema = z.strictObject({
  /**
   * The summary field's value; without one, the plain text of the first
   * public rich text field, cut at a word to `SUMMARY_MAX_LENGTH`; `null`
   * without either.
   */
  summary: z.string().nullable(),
  summarySource: z.enum(["field", "derived"]).nullable(),
  /** The image field's media, when it is published and found. */
  image: PublicMediaSchema.nullable(),
});

export type EntryPreview = z.infer<typeof EntryPreviewSchema>;

/** The longest summary derived from an entry's text, in characters. */
export const SUMMARY_MAX_LENGTH = 500;
