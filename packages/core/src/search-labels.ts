import {
  countEntries,
  type Database,
  type EntriesRepository,
  pendingSearchLabels,
  searchLabelState,
  sessionOf,
  setSearchLabelState,
  setSearchLabels,
  transaction,
} from "@coreleaf/db";
import {
  type Collection,
  foldForSearch,
  resolveSlugSource,
  SEARCH_FOLD_VERSION,
} from "@coreleaf/schema";

/**
 * The search label of an entry (ADR 0017): its `slugSource` value when that
 * is text with something in it, else its slug, folded by `foldForSearch`.
 */
export function searchLabelOf(slug: string, value: unknown): string {
  const folded = typeof value === "string" ? foldForSearch(value) : "";
  return folded !== "" ? folded : foldForSearch(slug);
}

/** The label of a stored entry of a collection. */
export function entrySearchLabel(
  collection: Collection,
  entry: { slug: string; values: Record<string, unknown> },
): string {
  const field = resolveSlugSource(collection);
  return searchLabelOf(entry.slug, field === null ? undefined : entry.values[field]);
}

/**
 * What a collection's labels are made of, as `cms_collections.search_source`
 * keeps it: the fold version and the field (`1:title`, or `1:` for the slug).
 */
export function searchSourceOf(collection: Collection): string {
  return `${SEARCH_FOLD_VERSION}:${resolveSlugSource(collection) ?? ""}`;
}

export const SEARCH_LABEL_BATCH = 500;

export interface SearchLabelRun {
  database: Database;
  collection: Collection;
  repository: EntriesRepository;
  logger: { info(message: string): void };
  batchSize?: number | undefined;
  /** After each batch: renews the schema lease (and lets tests stop a run). */
  afterBatch?: (() => Promise<void>) | undefined;
}

/**
 * Brings a collection's search labels up to date, in batches of one
 * transaction each, so a large collection never holds the writers for long.
 *
 * - The labels are current (`search_source` matches) and none is missing:
 *   nothing is read or written.
 * - The source changed (another `slugSource`, or another fold version): every
 *   entry is labelled again, in id order. Each batch saves its cursor with
 *   its labels, so a stopped run resumes after the last batch it wrote, and
 *   `search_source` is written only once the last batch is done.
 * - Entries without a label (written before the column existed, or not by
 *   the entries service) are labelled.
 *
 * Until an entry has its label, `q` still finds it by its slug. Returns the
 * number of entries labelled, or `null` when there was nothing to do.
 */
export async function updateSearchLabels(run: SearchLabelRun): Promise<number | null> {
  const { database, collection, repository, logger } = run;
  const slug = collection.slug;
  const session = sessionOf(database);
  const source = searchSourceOf(collection);
  const field = resolveSlugSource(collection);
  const state = await searchLabelState(session, slug);
  const changed = state.source !== source;
  const pending = await pendingSearchLabels(session, slug);
  if (!changed && pending === 0) return null;

  const resumeAfter = changed && state.progress?.source === source ? state.progress.after : null;
  const scope = changed ? await countEntries(session, slug) : pending;
  logger.info(
    `Search labels of collection "${slug}": computing ${scope} entries${changed ? ` (source ${source})` : " without a label"}${resumeAfter === null ? "" : ", resuming"}`,
  );
  const limit = run.batchSize ?? SEARCH_LABEL_BATCH;
  let labelled = 0;
  const pass = async (onlyPending: boolean, start: string | null) => {
    let after = start;
    for (;;) {
      const rows = await repository.searchLabelSources(session, {
        field,
        after,
        pending: onlyPending,
        limit,
      });
      const last = rows.at(-1);
      if (last === undefined) return;
      await transaction(database, async (tx) => {
        await setSearchLabels(
          tx,
          rows.map((row) => ({ id: row.id, label: searchLabelOf(row.slug, row.value) })),
        );
        if (!onlyPending) {
          await setSearchLabelState(tx, slug, {
            source: state.source,
            progress: { source, after: last.id },
          });
        }
      });
      labelled += rows.length;
      after = last.id;
      await run.afterBatch?.();
    }
  };
  if (changed) await pass(false, resumeAfter);
  await pass(true, null);
  if (changed) await setSearchLabelState(session, slug, { source, progress: null });
  logger.info(`Search labels of collection "${slug}": done, ${labelled} entries labelled`);
  return labelled;
}
