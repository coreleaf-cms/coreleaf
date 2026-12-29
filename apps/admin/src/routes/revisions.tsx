import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import { ApiError, api, type EntryResponse, type RevisionResponse } from "@coreleaf/sdk";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";

const PAGE = 20;

/** The cache key of an entry's revisions, to refresh them after a save. */
export const revisionsKey = (collection: string, id: string) =>
  ["entries", collection, id, "revisions"] as const;

/**
 * The revisions of an entry, newest first: date, author and status. Any but
 * the newest (the entry as it is) can be put back, after a confirmation; the
 * restore is a new change and keeps the status. No diff in this phase.
 */
export function Revisions({
  collection,
  entry,
  canRestore,
  dirty,
  onRestored,
}: {
  collection: string;
  entry: EntryResponse;
  canRestore: boolean;
  /** The form has unsaved changes, which a restore drops. */
  dirty: boolean;
  onRestored(entry: EntryResponse): void;
}) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const [chosen, setChosen] = useState<RevisionResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const params = { collection, id: entry.id };
  const pages = useInfiniteQuery({
    queryKey: revisionsKey(collection, entry.id),
    queryFn: ({ pageParam }) =>
      cms.request(api.entries.revisions, { params, query: { limit: PAGE, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.length * PAGE;
      return loaded < last.total ? loaded : undefined;
    },
  });
  const revisions = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(iso),
    );

  async function restore(revision: RevisionResponse) {
    setBusy(true);
    setError(null);
    try {
      const restored = await cms.request(api.entries.restoreRevision, {
        params: { ...params, revisionId: revision.id },
      });
      setChosen(null);
      onRestored(restored);
      await pages.refetch();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="revisions-title" className="flex flex-col gap-2">
      <h2 id="revisions-title" className="text-lg font-medium">
        {t("revisions.title")}
      </h2>
      {pages.isPending ? (
        <p className="text-sm text-muted-foreground">{t("form.loading")}</p>
      ) : revisions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("revisions.empty")}</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {revisions.map((revision, i) => (
            <li
              key={revision.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <span>
                <time dateTime={revision.createdAt}>{when(revision.createdAt)}</time>
                {" · "}
                {revision.author?.name ?? t("revisions.unknownAuthor")}
                {" · "}
                {t(`status.${revision.status}`)}
              </span>
              {i === 0 ? (
                <span className="text-muted-foreground">{t("revisions.current")}</span>
              ) : (
                canRestore && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label={t("revisions.restoreOne", { when: when(revision.createdAt) })}
                    onClick={() => setChosen(revision)}
                  >
                    {t("revisions.restore")}
                  </Button>
                )
              )}
            </li>
          ))}
        </ol>
      )}
      {pages.hasNextPage && (
        <Button type="button" variant="ghost" size="sm" onClick={() => void pages.fetchNextPage()}>
          {t("form.showMore")}
        </Button>
      )}
      <Dialog open={chosen !== null} onOpenChange={(open) => !open && setChosen(null)}>
        {chosen !== null && (
          <DialogContent>
            <DialogTitle>{t("revisions.restoreTitle")}</DialogTitle>
            <DialogDescription>
              {t("revisions.restoreDescription", { when: when(chosen.createdAt) })}
            </DialogDescription>
            {dirty && <p className="text-sm text-danger">{t("revisions.dropsChanges")}</p>}
            {error !== null && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="secondary" onClick={() => setChosen(null)}>
                {t("entry.cancel")}
              </Button>
              <Button disabled={busy} onClick={() => void restore(chosen)}>
                {t("revisions.restore")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
