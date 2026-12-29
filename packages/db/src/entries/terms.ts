import { quote } from "../collections/ddl.ts";
import type { TableSet } from "../collections/types.ts";
import { fromDatabaseValue, toDatabaseValue } from "../collections/values.ts";
import { type Executor, executorFor, type Session } from "../session.ts";
import { isUuid } from "./queries.ts";

/** Terms of taxonomies and their assignment to entries (ADR 0013). */

export interface TermRecord {
  id: string;
  taxonomy: string;
  slug: string;
  name: string;
  description: string | null;
  parent: string | null;
  position: number | null;
  createdAt: string;
  updatedAt: string;
}

export type TermChanges = Partial<
  Pick<TermRecord, "slug" | "name" | "description" | "parent" | "position">
>;

interface TermRow {
  id: string;
  taxonomy: string;
  slug: string;
  name: string;
  description: string | null;
  parent: string | null;
  position: unknown;
  created_at: unknown;
  updated_at: unknown;
}

const time = (ex: Executor, iso: string) => toDatabaseValue(ex.dialect, { kind: "timestamp" }, iso);
const readTime = (ex: Executor, value: unknown) =>
  fromDatabaseValue(ex.dialect, { kind: "timestamp" }, value) as string;

function toTerm(ex: Executor, row: TermRow): TermRecord {
  return {
    id: String(row.id),
    taxonomy: row.taxonomy,
    slug: row.slug,
    name: row.name,
    description: row.description,
    parent: row.parent === null ? null : String(row.parent),
    position: row.position === null ? null : Number(row.position),
    createdAt: readTime(ex, row.created_at),
    updatedAt: readTime(ex, row.updated_at),
  };
}

export async function insertTerm(session: Session, term: TermRecord): Promise<void> {
  const ex = executorFor(session);
  await ex.run(
    "INSERT INTO cms_terms (id, taxonomy, slug, name, description, parent, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      term.id,
      term.taxonomy,
      term.slug,
      term.name,
      term.description,
      term.parent,
      term.position,
      time(ex, term.createdAt),
      time(ex, term.updatedAt),
    ],
  );
}

export async function updateTerm(
  session: Session,
  id: string,
  changes: TermChanges,
  updatedAt: string,
): Promise<void> {
  const ex = executorFor(session);
  const entries = Object.entries(changes);
  await ex.run(
    `UPDATE cms_terms SET ${[...entries.map(([key]) => `${key} = ?`), "updated_at = ?"].join(", ")} WHERE id = ?`,
    [...entries.map(([, value]) => value ?? null), time(ex, updatedAt), id],
  );
}

export async function getTerm(session: Session, id: string): Promise<TermRecord | null> {
  if (!isUuid(id)) return null;
  const ex = executorFor(session);
  const [row] = await ex.all<TermRow>("SELECT * FROM cms_terms WHERE id = ?", [id]);
  return row === undefined ? null : toTerm(ex, row);
}

export interface TermQuery {
  /** A term id, or `null` for top-level terms. */
  parent?: string | null | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

/** Terms of a taxonomy by `position` (nulls last), then name. */
export async function listTerms(
  session: Session,
  taxonomy: string,
  query: TermQuery = {},
): Promise<{ items: TermRecord[]; total: number }> {
  const ex = executorFor(session);
  const where = ["taxonomy = ?"];
  const params: unknown[] = [taxonomy];
  if (query.parent !== undefined) {
    where.push(query.parent === null ? "parent IS NULL" : "parent = ?");
    if (query.parent !== null) params.push(isUuid(query.parent) ? query.parent : null);
  }
  const condition = where.join(" AND ");
  const limit = Math.max(0, Math.min(query.limit ?? 100, 1000));
  const offset = Math.max(0, query.offset ?? 0);
  const rows = await ex.all<TermRow>(
    `SELECT * FROM cms_terms WHERE ${condition} ORDER BY CASE WHEN position IS NULL THEN 1 ELSE 0 END, position, name, id LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const [count] = await ex.all<{ n: number | string }>(
    `SELECT count(*) AS n FROM cms_terms WHERE ${condition}`,
    params,
  );
  return { items: rows.map((row) => toTerm(ex, row)), total: Number(count?.n ?? 0) };
}

/** The ids of a taxonomy's terms with these slugs; slugs without a term are left out. */
export async function termIdsBySlug(
  session: Session,
  taxonomy: string,
  slugs: readonly string[],
): Promise<Map<string, string>> {
  if (slugs.length === 0) return new Map();
  const ex = executorFor(session);
  const rows = await ex.all<{ id: unknown; slug: string }>(
    `SELECT id, slug FROM cms_terms WHERE taxonomy = ? AND slug IN (${slugs.map(() => "?").join(", ")})`,
    [taxonomy, ...slugs],
  );
  return new Map(rows.map((row) => [row.slug, String(row.id)]));
}

/** Slugs of a taxonomy that are `base` or `base-<n>`, for picking a free suffix. */
export async function termSlugsLike(
  session: Session,
  taxonomy: string,
  base: string,
  exceptId?: string,
): Promise<string[]> {
  const except = exceptId !== undefined && isUuid(exceptId);
  const rows = await executorFor(session).all<{ slug: string }>(
    `SELECT slug FROM cms_terms WHERE taxonomy = ? AND (slug = ? OR slug LIKE ?)${except ? " AND id <> ?" : ""}`,
    [taxonomy, base, `${base}-%`, ...(except ? [exceptId] : [])],
  );
  return rows.map((r) => r.slug);
}

/** Every term of a taxonomy, id and slug, by slug. */
export async function termSlugs(
  session: Session,
  taxonomy: string,
): Promise<{ id: string; slug: string }[]> {
  const rows = await executorFor(session).all<{ id: unknown; slug: string }>(
    "SELECT id, slug FROM cms_terms WHERE taxonomy = ? ORDER BY slug",
    [taxonomy],
  );
  return rows.map((row) => ({ id: String(row.id), slug: row.slug }));
}

/**
 * Deletes a term. Its children move to its parent (ADR 0013); assignments are
 * deleted and `term` fields cleared by the foreign keys; its slug history goes too.
 */
export async function deleteTerm(session: Session, id: string): Promise<void> {
  const ex = executorFor(session);
  await ex.run(
    "UPDATE cms_terms SET parent = (SELECT p.parent FROM cms_terms p WHERE p.id = ?) WHERE parent = ?",
    [id, id],
  );
  await ex.run("DELETE FROM cms_slug_history WHERE subject_type = 'term' AND subject_id = ?", [id]);
  await ex.run("DELETE FROM cms_terms WHERE id = ?", [id]);
}

export interface TermUsageItem {
  kind: "collection" | "singleton";
  slug: string;
  /** Path of the field: `size`, `variants.size`; `supports.taxonomies` for assignments. */
  field: string;
  /** Entries (or singleton locales) that would lose the term. */
  count: number;
}

export interface TermUsage {
  items: TermUsageItem[];
  /** Distinct entries affected, across assignments and `term` fields. */
  entries: number;
}

/** What deleting a term would change: the dry run of ADR 0013. */
export async function termUsage(
  session: Session,
  termId: string,
  sets: readonly TableSet[],
): Promise<TermUsage> {
  const ex = executorFor(session);
  const items: TermUsageItem[] = [];
  const entrySources: { text: string; params: unknown[] }[] = [
    { text: "SELECT entry_id AS owner FROM cms_entry_terms WHERE term_id = ?", params: [termId] },
  ];
  const assignments = await countDistinct(
    ex,
    entrySources[0] as { text: string; params: unknown[] },
  );
  for (const set of sets) {
    const owner = set.kind === "collection" ? "entry_id" : "locale";
    for (const table of set.tables) {
      for (const key of table.foreignKeys) {
        const [column] = key.columns;
        if (key.table !== "cms_terms" || column === undefined) continue;
        const description = table.columns.find((c) => c.name === column);
        const source = {
          text: `SELECT ${quote(owner)} AS owner FROM ${quote(table.name)} WHERE ${quote(column)} = ?`,
          params: [termId],
        };
        const count = await countDistinct(ex, source);
        if (count === 0) continue;
        const path = table.role === "join" ? table.field : (description?.field ?? []);
        items.push({ kind: set.kind, slug: set.slug, field: path.join("."), count });
        if (set.kind === "collection") entrySources.push(source);
      }
    }
  }
  const entries = await countDistinct(ex, {
    text: entrySources.map((s) => s.text).join(" UNION "),
    params: entrySources.flatMap((s) => s.params),
  });
  if (assignments > 0) {
    const rows = await ex.all<{ collection: string; n: number | string }>(
      "SELECT e.collection, count(*) AS n FROM cms_entry_terms et JOIN cms_entries e ON e.id = et.entry_id WHERE et.term_id = ? GROUP BY e.collection ORDER BY e.collection",
      [termId],
    );
    items.unshift(
      ...rows.map((row) => ({
        kind: "collection" as const,
        slug: row.collection,
        field: "supports.taxonomies",
        count: Number(row.n),
      })),
    );
  }
  return { items, entries };
}

async function countDistinct(ex: Executor, source: { text: string; params: unknown[] }) {
  const [row] = await ex.all<{ n: number | string }>(
    `SELECT count(DISTINCT owner) AS n FROM (${source.text}) AS sources`,
    source.params,
  );
  return Number(row?.n ?? 0);
}

/** Terms of a taxonomy, and how many of them have a parent. */
export async function countTerms(
  session: Session,
  taxonomy: string,
): Promise<{ terms: number; withParent: number }> {
  const [row] = await executorFor(session).all<{ n: number | string; p: number | string }>(
    "SELECT count(*) AS n, count(parent) AS p FROM cms_terms WHERE taxonomy = ?",
    [taxonomy],
  );
  return { terms: Number(row?.n ?? 0), withParent: Number(row?.p ?? 0) };
}

/** Removes every parent of a taxonomy's terms (hierarchical → flat, ADR 0013). */
export async function flattenTerms(session: Session, taxonomy: string): Promise<void> {
  await executorFor(session).run("UPDATE cms_terms SET parent = NULL WHERE taxonomy = ?", [
    taxonomy,
  ]);
}

/** Deletes every term of a taxonomy with their assignments and slug history. */
export async function deleteTaxonomyTerms(session: Session, taxonomy: string): Promise<void> {
  const ex = executorFor(session);
  await ex.run(
    "DELETE FROM cms_slug_history WHERE subject_type = 'term' AND subject_id IN (SELECT id FROM cms_terms WHERE taxonomy = ?)",
    [taxonomy],
  );
  await ex.run("UPDATE cms_terms SET parent = NULL WHERE taxonomy = ?", [taxonomy]);
  await ex.run("DELETE FROM cms_terms WHERE taxonomy = ?", [taxonomy]);
}

// --- Entry terms -------------------------------------------------------------

/** Term ids by taxonomy for several entries, in their stored order. */
export async function loadEntryTerms(
  ex: Executor,
  entryIds: readonly string[],
): Promise<Map<string, Record<string, string[]>>> {
  const terms = new Map<string, Record<string, string[]>>(entryIds.map((id) => [id, {}]));
  if (entryIds.length === 0) return terms;
  const rows = await ex.all<{ entry_id: string; taxonomy: string; term_id: string }>(
    `SELECT et.entry_id, t.taxonomy, et.term_id FROM cms_entry_terms et JOIN cms_terms t ON t.id = et.term_id WHERE et.entry_id IN (${entryIds.map(() => "?").join(", ")}) ORDER BY et.entry_id, t.taxonomy, et.position, et.term_id`,
    [...entryIds],
  );
  for (const row of rows) {
    const byTaxonomy = terms.get(String(row.entry_id));
    if (byTaxonomy === undefined) continue;
    const list = byTaxonomy[row.taxonomy] ?? [];
    list.push(String(row.term_id));
    byTaxonomy[row.taxonomy] = list;
  }
  return terms;
}

/** Replaces the terms of one taxonomy on an entry, keeping their order (ADR 0013). */
export async function setEntryTerms(
  session: Session,
  entryId: string,
  taxonomy: string,
  termIds: readonly string[],
): Promise<void> {
  const ex = executorFor(session);
  await ex.run(
    "DELETE FROM cms_entry_terms WHERE entry_id = ? AND term_id IN (SELECT id FROM cms_terms WHERE taxonomy = ?)",
    [entryId, taxonomy],
  );
  for (const [position, termId] of termIds.entries()) {
    await ex.run("INSERT INTO cms_entry_terms (entry_id, term_id, position) VALUES (?, ?, ?)", [
      entryId,
      termId,
      position,
    ]);
  }
}
