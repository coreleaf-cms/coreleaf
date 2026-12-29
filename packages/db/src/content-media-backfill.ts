import type { Collection, Singleton } from "@coreleaf/schema";
import { describeCollection, describeSingleton } from "./collections/describe.ts";
import type { TableSet } from "./collections/types.ts";
import { fromDatabaseValue } from "./collections/values.ts";
import { isUuid, readSetting, writeSetting } from "./entries/queries.ts";
import { executorFor, type Session } from "./session.ts";

/**
 * What the one-time run that registers the media of already stored rich text
 * needs (`cms_content_media`, ADR 0022). Its record is a row of `cms_settings`.
 */

const RECORD = "internal.data.content_media";

export interface ContentMediaCursor {
  /** `collection/<slug>` or `singleton/<slug>`: definitions are walked in this order. */
  definition: string;
  /** The last owner done: an entry id, or a singleton's locale. */
  after: string;
}

export interface ContentMediaRecord {
  done: boolean;
  cursor: ContentMediaCursor | null;
}

export async function contentMediaRecord(session: Session): Promise<ContentMediaRecord> {
  const value = (await readSetting(session, RECORD)) as Partial<ContentMediaRecord> | undefined;
  return { done: value?.done === true, cursor: value?.cursor ?? null };
}

export async function setContentMediaRecord(
  session: Session,
  record: ContentMediaRecord,
): Promise<void> {
  await writeSetting(session, RECORD, record);
}

export interface RichTextDefinition {
  key: string;
  set: TableSet;
  /** The `richText` fields and their columns in the main table. */
  fields: { name: string; column: string }[];
}

/**
 * Every stored definition with a `richText` field, in key order, those the
 * code no longer defines included: their content is still there.
 */
export async function richTextDefinitions(session: Session): Promise<RichTextDefinition[]> {
  const ex = executorFor(session);
  const out: RichTextDefinition[] = [];
  for (const kind of ["collection", "singleton"] as const) {
    const rows = await ex.all<{ definition: unknown }>(`SELECT definition FROM cms_${kind}s`);
    for (const row of rows) {
      const definition = (
        typeof row.definition === "string" ? JSON.parse(row.definition) : row.definition
      ) as Collection | Singleton;
      const set =
        kind === "collection"
          ? describeCollection(definition as Collection)
          : describeSingleton(definition as Singleton);
      const fields = definition.fields.flatMap((field) => {
        if (field.type !== "richText") return [];
        const column = set.tables[0]?.columns.find(
          (c) => c.field.length === 1 && c.field[0] === field.name,
        )?.name;
        return column === undefined ? [] : [{ name: field.name, column }];
      });
      if (fields.length > 0) out.push({ key: `${kind}/${set.slug}`, set, fields });
    }
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : 1));
}

/**
 * A batch of stored documents, in owner order after `after`. Call it inside
 * the transaction that registers them: on Postgres the rows are locked, so a
 * concurrent save waits and then writes its own references. `lock: false`
 * only reads them, for a count.
 */
export async function richTextRows(
  session: Session,
  definition: RichTextDefinition,
  after: string | null,
  limit: number,
  options: { lock?: boolean } = {},
): Promise<{ owner: string; values: Record<string, unknown> }[]> {
  const ex = executorFor(session);
  const main = definition.set.tables[0];
  if (main === undefined) return [];
  const owner = definition.set.kind === "collection" ? "entry_id" : "locale";
  const columns = definition.fields.map((field) => `"${field.column}"`).join(", ");
  const rows = await ex.all<Record<string, unknown>>(
    `SELECT "${owner}" AS owner_key, ${columns} FROM "${main.name}"${after === null ? "" : ` WHERE "${owner}" > ?`} ORDER BY "${owner}" LIMIT ${Math.max(1, Math.trunc(limit))}${ex.dialect === "postgres" && options.lock !== false ? " FOR UPDATE" : ""}`,
    after === null ? [] : [after],
  );
  return rows.map((row) => ({
    owner: String(row["owner_key"]),
    values: Object.fromEntries(
      definition.fields.map((field) => [
        field.name,
        fromDatabaseValue(ex.dialect, { kind: "json" }, row[field.column]),
      ]),
    ),
  }));
}

/** Which of the ids are media items. */
export async function existingMediaIds(
  session: Session,
  ids: readonly string[],
): Promise<Set<string>> {
  const ex = executorFor(session);
  const found = new Set<string>();
  for (const id of new Set(ids)) {
    if (!isUuid(id)) continue;
    const [row] = await ex.all("SELECT 1 AS hit FROM cms_media WHERE id = ?", [id]);
    if (row !== undefined) found.add(id);
  }
  return found;
}
