import type { TableSet } from "./collections/types.ts";
import { executorFor, type Session } from "./session.ts";
import { uuidv7 } from "./uuid.ts";

/**
 * The media used inside rich text (images), registered in `cms_content_media`
 * so a media item in use cannot be deleted, as with media fields (ADR 0015,
 * ADR 0022). Rows are kept by column, which the migrations of a definition
 * rename or delete with it.
 */

export interface ContentMediaReference {
  /** The `richText` field that holds the image. */
  field: string;
  mediaId: string;
}

type Owner = { entryId: string } | { singleton: string; locale: string };

async function replace(
  session: Session,
  set: TableSet,
  owner: Owner,
  fields: readonly string[],
  references: readonly ContentMediaReference[],
): Promise<void> {
  const ex = executorFor(session);
  const columnOf = (field: string) =>
    set.tables[0]?.columns.find((c) => c.field.length === 1 && c.field[0] === field)?.name;
  const entryId = "entryId" in owner ? owner.entryId : null;
  const singleton = "singleton" in owner ? owner.singleton : null;
  const locale = "singleton" in owner ? owner.locale : null;
  const where = entryId === null ? "singleton = ? AND locale = ?" : "entry_id = ?";
  const params = entryId === null ? [singleton, locale] : [entryId];
  for (const field of fields) {
    const column = columnOf(field);
    if (column === undefined) continue;
    await ex.run(`DELETE FROM cms_content_media WHERE ${where} AND column_name = ?`, [
      ...params,
      column,
    ]);
    const ids = new Set(references.filter((r) => r.field === field).map((r) => r.mediaId));
    for (const mediaId of ids) {
      await ex.run(
        "INSERT INTO cms_content_media (id, media_id, entry_id, singleton, locale, column_name) VALUES (?, ?, ?, ?, ?, ?)",
        [uuidv7(), mediaId, entryId, singleton, locale, column],
      );
    }
  }
}

/** Replaces the media an entry uses in the given `richText` fields. */
export const setEntryContentMedia = (
  session: Session,
  set: TableSet,
  entryId: string,
  fields: readonly string[],
  references: readonly ContentMediaReference[],
): Promise<void> => replace(session, set, { entryId }, fields, references);

/** Replaces the media a singleton uses in one locale, in the given `richText` fields. */
export const setSingletonContentMedia = (
  session: Session,
  set: TableSet,
  locale: string,
  fields: readonly string[],
  references: readonly ContentMediaReference[],
): Promise<void> => replace(session, set, { singleton: set.slug, locale }, fields, references);
