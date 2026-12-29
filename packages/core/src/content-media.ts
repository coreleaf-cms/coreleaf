import {
  contentMediaRecord,
  type Database,
  existingMediaIds,
  richTextDefinitions,
  richTextRows,
  sessionOf,
  setContentMediaRecord,
  setEntryContentMedia,
  setSingletonContentMedia,
  transaction,
} from "@coreleaf/db";
import type { ContentRegistry } from "@coreleaf/schema";
import { contentMedia } from "./rich-text.ts";

export const CONTENT_MEDIA_BATCH = 500;

export interface ContentMediaRun {
  database: Database;
  content: ContentRegistry;
  logger: { info(message: string): void; warn(message: string): void };
  batchSize?: number | undefined;
  /** After each batch: renews the schema lease (and lets tests stop a run). */
  afterBatch?: (() => Promise<void>) | undefined;
}

/**
 * Registers the media of the rich text stored before `cms_content_media`
 * existed (ADR 0022). A data migration: it runs once, in batches of one
 * transaction each, resumes after the last batch written, and is recorded
 * when done. Returns the number of entries and singleton locales read, or
 * `null` when it had already run. References to media that no longer exists
 * are skipped with a warning.
 */
export async function indexContentMedia(run: ContentMediaRun): Promise<number | null> {
  const { database, content, logger } = run;
  const session = sessionOf(database);
  const record = await contentMediaRecord(session);
  if (record.done) return null;

  const limit = run.batchSize ?? CONTENT_MEDIA_BATCH;
  let cursor = record.cursor;
  let read = 0;
  let missing = 0;
  const definitions = await richTextDefinitions(session);
  for (const definition of definitions) {
    if (cursor !== null && definition.key < cursor.definition) continue;
    let after = cursor?.definition === definition.key ? cursor.after : null;
    const names = definition.fields.map((field) => field.name);
    for (;;) {
      const count = await transaction(database, async (tx) => {
        const rows = await richTextRows(tx, definition, after, limit);
        if (rows.length === 0) return 0;
        if (read === 0) {
          logger.info(
            `Media used in rich text: registering what is already stored${record.cursor === null ? "" : ", resuming"}`,
          );
        }
        for (const row of rows) {
          const references = contentMedia(content, row.values, names);
          const found = await existingMediaIds(
            tx,
            references.map((r) => r.mediaId),
          );
          const kept = references.filter((r) => found.has(r.mediaId));
          missing += references.length - kept.length;
          if (definition.set.kind === "collection") {
            await setEntryContentMedia(tx, definition.set, row.owner, names, kept);
          } else {
            await setSingletonContentMedia(tx, definition.set, row.owner, names, kept);
          }
        }
        after = rows.at(-1)?.owner ?? after;
        cursor = { definition: definition.key, after: after as string };
        await setContentMediaRecord(tx, { done: false, cursor });
        return rows.length;
      });
      if (count === 0) break;
      read += count;
      await run.afterBatch?.();
    }
  }
  await setContentMediaRecord(session, { done: true, cursor: null });
  if (read > 0)
    logger.info(`Media used in rich text: done, ${read} entries and singleton locales read`);
  if (missing > 0) {
    logger.warn(
      `Media used in rich text: ${missing} references point to media that does not exist and were skipped`,
    );
  }
  return read;
}
