import { fromDatabaseValue } from "./collections/values.ts";
import { type Executor, executorFor, type Session } from "./session.ts";
import { uuidv7 } from "./uuid.ts";

/**
 * The log of a content pack's load (ADR 0063), in `cms_content_load`: each
 * step is recorded before the core's service runs it, so a load cut short can
 * be undone. Internal: never exported with the configuration.
 */

export const CONTENT_LOAD_KINDS = [
  "media",
  "file",
  "term",
  "entry",
  "menu",
  "singleton",
  "setting",
  "menu_location",
] as const;
export type ContentLoadKind = (typeof CONTENT_LOAD_KINDS)[number];

export interface ContentLoadStep {
  seq: number;
  kind: ContentLoadKind;
  /** The element's natural key, unique within its kind. */
  key: string;
  /** The element's id, once the service answered. */
  elementId: string | null;
  /** The load clashed with someone else's element, which it never removes. */
  clash: boolean;
  before: unknown;
  written: unknown;
}

interface StepRow {
  seq: number | bigint;
  kind: string;
  key: string;
  element_id: string | null;
  clash: unknown;
  before: unknown;
  written: unknown;
}

const json = (ex: Executor) => (ex.dialect === "postgres" ? "CAST(? AS text)::jsonb" : "?");
const encode = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
const decode = (ex: Executor, value: unknown) =>
  value === null || value === undefined
    ? null
    : fromDatabaseValue(ex.dialect, { kind: "json" }, value);
const kindOf = (kind: string): ContentLoadKind => {
  const known = CONTENT_LOAD_KINDS.find((k) => k === kind);
  if (known === undefined) throw new Error(`Unknown step of a content load: "${kind}"`);
  return known;
};

/**
 * Records a step before it runs, after every step recorded so far. A step of
 * the same kind and key already recorded is an error: the log was not cleared.
 */
export async function recordLoadStep(
  session: Session,
  step: { kind: ContentLoadKind; key: string; before?: unknown; written?: unknown },
): Promise<void> {
  const ex = executorFor(session);
  const [last] = await ex.all<{ seq: number | bigint | null }>(
    "SELECT max(seq) AS seq FROM cms_content_load",
    [],
  );
  const seq = last?.seq === null || last?.seq === undefined ? 1 : Number(last.seq) + 1;
  const now = new Date();
  await ex.run(
    `INSERT INTO cms_content_load (id, seq, kind, key, element_id, clash, before, written, created_at) VALUES (?, ?, ?, ?, NULL, ?, ${json(ex)}, ${json(ex)}, ?)`,
    [
      uuidv7(),
      seq,
      step.kind,
      step.key,
      ex.dialect === "postgres" ? false : 0,
      encode(step.before),
      encode(step.written),
      ex.dialect === "sqlite" ? now.getTime() : now.toISOString(),
    ],
  );
}

/** Notes the id of a step's element, once the service answered. */
export async function setLoadStepElement(
  session: Session,
  kind: ContentLoadKind,
  key: string,
  elementId: string,
): Promise<void> {
  await executorFor(session).run(
    "UPDATE cms_content_load SET element_id = ? WHERE kind = ? AND key = ?",
    [elementId, kind, key],
  );
}

/** Notes the value a step wrote, read back after the service answered. */
export async function setLoadStepWritten(
  session: Session,
  kind: ContentLoadKind,
  key: string,
  written: unknown,
): Promise<void> {
  const ex = executorFor(session);
  await ex.run(`UPDATE cms_content_load SET written = ${json(ex)} WHERE kind = ? AND key = ?`, [
    encode(written),
    kind,
    key,
  ]);
}

/** Marks a step whose element is someone else's: it is never removed. */
export async function markLoadStepClash(
  session: Session,
  kind: ContentLoadKind,
  key: string,
): Promise<void> {
  const ex = executorFor(session);
  await ex.run("UPDATE cms_content_load SET clash = ? WHERE kind = ? AND key = ?", [
    ex.dialect === "postgres" ? true : 1,
    kind,
    key,
  ]);
}

/** Every step, in the order they were recorded. */
export async function listLoadSteps(session: Session): Promise<ContentLoadStep[]> {
  const ex = executorFor(session);
  const rows = await ex.all<StepRow>(
    "SELECT seq, kind, key, element_id, clash, before, written FROM cms_content_load ORDER BY seq",
    [],
  );
  return rows.map((row) => ({
    seq: Number(row.seq),
    kind: kindOf(row.kind),
    key: row.key,
    elementId: row.element_id === null ? null : String(row.element_id),
    clash: row.clash === true || Number(row.clash) === 1,
    before: decode(ex, row.before),
    written: decode(ex, row.written),
  }));
}

/** Removes a step, once it is undone. */
export async function deleteLoadStep(
  session: Session,
  kind: ContentLoadKind,
  key: string,
): Promise<void> {
  await executorFor(session).run("DELETE FROM cms_content_load WHERE kind = ? AND key = ?", [
    kind,
    key,
  ]);
}

/** Empties the log. */
export async function clearLoadLog(session: Session): Promise<void> {
  await executorFor(session).run("DELETE FROM cms_content_load", []);
}

/**
 * Entries (those in the trash included), terms and media, leaving out the
 * elements the log says the load made: what makes a site not empty.
 */
export async function countSiteContent(
  session: Session,
): Promise<{ entries: number; terms: number; media: number }> {
  const ex = executorFor(session);
  const count = async (table: string, kind: ContentLoadKind) => {
    const [row] = await ex.all<{ n: number | bigint }>(
      `SELECT count(*) AS n FROM ${table} WHERE CAST(id AS text) NOT IN (SELECT element_id FROM cms_content_load WHERE kind = ? AND element_id IS NOT NULL AND clash = ?)`,
      [kind, ex.dialect === "postgres" ? false : 0],
    );
    return Number(row?.n ?? 0);
  };
  return {
    entries: await count("cms_entries", "entry"),
    terms: await count("cms_terms", "term"),
    media: await count("cms_media", "media"),
  };
}

/**
 * The id of the element a step names by its natural key, or `null`: an entry
 * outside the trash by `collection/slug` in `locale`, a term by
 * `taxonomy/slug`, a media item by its original's storage key.
 */
export async function findLoadElement(
  session: Session,
  kind: "entry" | "term" | "media",
  key: string,
  locale: string,
): Promise<string | null> {
  const ex = executorFor(session);
  const split = (value: string) => {
    const at = value.indexOf("/");
    return [value.slice(0, at), value.slice(at + 1)] as const;
  };
  let rows: { id: unknown }[];
  if (kind === "entry") {
    const [collection, slug] = split(key);
    rows = await ex.all(
      "SELECT id FROM cms_entries WHERE collection = ? AND locale = ? AND slug = ? AND deleted_at IS NULL",
      [collection, locale, slug],
    );
  } else if (kind === "term") {
    const [taxonomy, slug] = split(key);
    rows = await ex.all("SELECT id FROM cms_terms WHERE taxonomy = ? AND slug = ?", [
      taxonomy,
      slug,
    ]);
  } else {
    rows = await ex.all("SELECT id FROM cms_media WHERE storage_key = ?", [key]);
  }
  const [row] = rows;
  return row === undefined ? null : String(row.id);
}
