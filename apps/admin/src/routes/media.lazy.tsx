import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  Label,
  useFormat,
  useTranslate,
} from "@coreleaf/admin-ui";
import {
  ApiError,
  api,
  type MediaInUseDetails,
  MediaInUseDetailsSchema,
  type MediaResponse,
  type MeResponse,
} from "@coreleaf/sdk";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, Link } from "@tanstack/react-router";
import { type DragEvent, useDeferredValue, useId, useState } from "react";
import { cms } from "../client.ts";
import { formatBytes, MEDIA_TYPE_FILTERS, type MediaTypeFilter } from "../media/format.ts";
import { UploadButton, UploadList } from "../media/upload-ui.tsx";
import { useUploads } from "../media/use-uploads.ts";
import { coreMessages } from "../messages.ts";

const session = getRouteApi("/session");

const PAGE = 30;
const SELECT = "h-9 rounded-md border border-border bg-surface px-3 text-sm";

const messageOf = (failure: unknown) =>
  failure instanceof Error ? failure.message : String(failure);

/** Only the uploader or someone with `media:edit_others` changes or deletes a file. */
const canEdit = (me: MeResponse, item: MediaResponse) =>
  me.capabilities.includes("media:edit_others") || item.createdBy?.id === me.id;

/**
 * The media library (task 7): every file, newest first, filtered by name,
 * type and uploader. Files are uploaded with the button or by dropping them on
 * the screen, at most three at once; each opens a panel with its details.
 */
function MediaLibrary() {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const id = useId();
  const [search, setSearch] = useState("");
  const [type, setType] = useState<MediaTypeFilter>("all");
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState<MediaResponse | null>(null);
  const [dragging, setDragging] = useState(false);
  const uploads = useUploads();
  const q = useDeferredValue(search.trim());

  const query = {
    ...(q !== "" && { q }),
    ...(MEDIA_TYPE_FILTERS[type] !== undefined && { mime: MEDIA_TYPE_FILTERS[type] }),
    ...(mine && { createdBy: me.id }),
  };
  const pages = useInfiniteQuery({
    queryKey: ["media", "library", query],
    queryFn: ({ pageParam }) =>
      cms.request(api.media.list, { query: { ...query, limit: PAGE, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.length * PAGE;
      return loaded < last.total ? loaded : undefined;
    },
  });
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const total = pages.data?.pages[0]?.total;
  const filtered = q !== "" || type !== "all" || mine;

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  return (
    <section
      aria-label={t("media.title")}
      className="relative flex flex-col gap-6"
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(false);
        uploads.add(event.dataTransfer.files);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("media.title")}</h1>
        <UploadButton label={t("media.upload")} multiple onFiles={uploads.add} />
      </div>
      <p className="text-sm text-muted-foreground">{t("media.dropHint")}</p>
      <UploadList items={uploads.items} onClear={uploads.clearFinished} />

      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-q`}>{t("media.search")}</Label>
          <Input
            id={`${id}-q`}
            type="search"
            value={search}
            maxLength={200}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-type`}>{t("media.type")}</Label>
          <select
            id={`${id}-type`}
            className={SELECT}
            value={type}
            onChange={(e) => setType(e.target.value as MediaTypeFilter)}
          >
            <option value="all">{t("media.typeAll")}</option>
            <option value="images">{t("media.typeImages")}</option>
            <option value="pdf">{t("media.typePdf")}</option>
          </select>
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          {t("media.mine")}
        </label>
        {total !== undefined && (
          <p className="ml-auto text-sm text-muted-foreground" aria-live="polite">
            {t("media.count", { count: total })}
          </p>
        )}
      </div>

      {pages.isPending && <p className="text-sm">{t("form.loading")}</p>}
      {pages.isError && (
        <p role="alert" className="text-sm text-danger">
          {messageOf(pages.error)}
        </p>
      )}
      {pages.isSuccess && items.length === 0 && (
        <p className="text-muted-foreground">
          {filtered ? t("media.noMatches") : t("media.empty")}
        </p>
      )}
      <ul
        aria-label={t("media.title")}
        className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6"
      >
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-label={t("media.open", { name: item.filename })}
              className="flex w-full flex-col gap-1 rounded-md border border-border p-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => setOpen(item)}
            >
              <Thumbnail item={item} />
              <span className="truncate text-xs">{item.filename}</span>
            </button>
          </li>
        ))}
      </ul>
      {pages.hasNextPage && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t("form.showMore")}
        </Button>
      )}

      {dragging && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md border-2 border-dashed border-ring bg-surface/80 text-lg font-medium"
        >
          {t("media.dropping")}
        </div>
      )}
      {open !== null && (
        <MediaDetails
          item={open}
          editable={canEdit(me, open)}
          onChange={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

/** An image's thumbnail, or the type of any other file. */
function Thumbnail({ item }: { item: MediaResponse }) {
  return item.mime.startsWith("image/") ? (
    <img src={item.url} alt="" loading="lazy" className="aspect-square w-full object-cover" />
  ) : (
    // The file's type, shown for the eye only, as generated content: its name already says it
    // to a screen reader, and the button's name must contain its visible text (WCAG 2.5.3).
    <span
      aria-hidden="true"
      data-type={item.mime.split("/")[1] ?? item.mime}
      className="flex aspect-square w-full items-center justify-center bg-muted text-sm font-medium uppercase text-muted-foreground before:content-[attr(data-type)]"
    />
  );
}

/** The details of one file: its alternative text, its URL, and deleting it. */
function MediaDetails({
  item,
  editable,
  onChange,
  onClose,
}: {
  item: MediaResponse;
  editable: boolean;
  onChange(item: MediaResponse): void;
  onClose(): void;
}) {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  const id = useId();
  const queryClient = useQueryClient();
  const [alt, setAlt] = useState(item.alt ?? "");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const image = item.mime.startsWith("image/");

  async function saveAlt() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const value = alt.trim();
      const saved = await cms.request(api.media.update, {
        params: { id: item.id },
        body: { alt: value === "" ? null : value },
      });
      onChange(saved);
      setNotice(t("media.altSaved"));
      await queryClient.invalidateQueries({ queryKey: ["media"] });
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  async function copyUrl() {
    setError(null);
    try {
      await navigator.clipboard.writeText(new URL(item.url, window.location.href).href);
      setNotice(t("media.copied"));
    } catch (failure) {
      setError(messageOf(failure));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle className="truncate">{item.filename}</DialogTitle>
        <DialogDescription className="sr-only">{t("media.details")}</DialogDescription>
        <div className="grid gap-4 sm:grid-cols-2">
          {image ? (
            <img
              src={item.url}
              alt={item.alt ?? ""}
              className="max-h-72 w-full rounded-md object-contain"
            />
          ) : (
            <Thumbnail item={item} />
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("media.file")}</dt>
            <dd className="break-all">{item.mime}</dd>
            <dt className="text-muted-foreground">{t("media.size")}</dt>
            <dd>{formatBytes(item.size, format.number)}</dd>
            {image && (
              <>
                <dt className="text-muted-foreground">{t("media.dimensions")}</dt>
                <dd>
                  {item.width !== null && item.height !== null
                    ? t("media.dimensionsValue", { width: item.width, height: item.height })
                    : t("media.notProcessed")}
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">{t("media.uploadedBy")}</dt>
            <dd>{item.createdBy?.name ?? t("media.unknownAuthor")}</dd>
            <dt className="text-muted-foreground">{t("media.uploadedAt")}</dt>
            <dd>{format.date(new Date(item.createdAt), { dateStyle: "medium" })}</dd>
            <dt className="text-muted-foreground">{t("media.storage")}</dt>
            <dd>{item.storage}</dd>
          </dl>
        </div>

        {image && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-alt`}>{t("media.alt")}</Label>
            <textarea
              id={`${id}-alt`}
              aria-describedby={`${id}-alt-help`}
              className="min-h-16 rounded-md border border-border bg-surface px-3 py-2 text-sm"
              value={alt}
              readOnly={!editable}
              onChange={(e) => setAlt(e.target.value)}
            />
            <p id={`${id}-alt-help`} className="text-xs text-muted-foreground">
              {t("media.altHelp")}
            </p>
            {editable && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="self-start"
                disabled={busy || alt.trim() === (item.alt ?? "")}
                onClick={() => void saveAlt()}
              >
                {t("media.saveAlt")}
              </Button>
            )}
          </div>
        )}
        {!editable && <p className="text-sm text-muted-foreground">{t("media.readOnly")}</p>}
        {notice !== null && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <DialogFooter className="flex-wrap">
          <Button type="button" variant="secondary" size="sm" onClick={() => void copyUrl()}>
            {t("media.copyUrl")}
          </Button>
          <Button asChild variant="secondary" size="sm">
            <a href={item.url} target="_blank" rel="noreferrer">
              {t("media.openFile")}
            </a>
          </Button>
          {editable && (
            <Button type="button" variant="danger" size="sm" onClick={() => setDeleting(true)}>
              {t("media.delete")}
            </Button>
          )}
        </DialogFooter>
        {deleting && (
          <DeleteMedia
            item={item}
            onCancel={() => setDeleting(false)}
            onDeleted={() => {
              setDeleting(false);
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Asks before deleting; when the file is in use, says where, linking each entry. */
function DeleteMedia({
  item,
  onCancel,
  onDeleted,
}: {
  item: MediaResponse;
  onCancel(): void;
  onDeleted(): void;
}) {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inUse, setInUse] = useState<MediaInUseDetails["references"] | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await cms.request(api.media.delete, { params: { id: item.id } });
      await queryClient.invalidateQueries({ queryKey: ["media"] });
      onDeleted();
    } catch (failure) {
      const details =
        failure instanceof ApiError && failure.code === "conflict"
          ? MediaInUseDetailsSchema.safeParse(failure.details)
          : null;
      if (details?.success === true) setInUse(details.data.references);
      else setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogTitle>{t("media.deleteTitle", { name: item.filename })}</DialogTitle>
        <DialogDescription>{t("media.deleteHelp")}</DialogDescription>
        {inUse !== null && <References references={inUse} />}
        {error !== null && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onCancel}>
            {t("entry.cancel")}
          </Button>
          <Button variant="danger" disabled={busy || inUse !== null} onClick={() => void remove()}>
            {t("media.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function References({ references }: { references: MediaInUseDetails["references"] }) {
  const t = useTranslate(coreMessages);
  const trashed = references.entries.some((entry) => entry.trashed);
  return (
    <div role="alert" className="flex flex-col gap-2 text-sm">
      <p>{t("media.inUse")}</p>
      <ul className="list-disc pl-5">
        {references.entries.map((entry) => (
          <li key={entry.id}>
            {entry.title === null ? (
              t("media.hiddenEntry", { collection: entry.collection })
            ) : (
              <Link
                to="/content/$collection/$id"
                params={{ collection: entry.collection, id: entry.id }}
                className="underline underline-offset-2"
              >
                {entry.title}
              </Link>
            )}
            {entry.trashed && (
              <span className="text-muted-foreground"> ({t("media.trashed")})</span>
            )}
          </li>
        ))}
        {references.singletons.map((singleton) => (
          <li key={singleton}>
            <Link
              to="/singletons/$singleton"
              params={{ singleton }}
              className="underline underline-offset-2"
            >
              {t("media.singleton", { name: singleton })}
            </Link>
          </li>
        ))}
        {references.settings.map((key) => (
          <li key={key}>
            {key === "site.logo" || key === "site.icon" ? (
              <Link
                to="/settings/$section"
                params={{ section: "general" }}
                className="underline underline-offset-2"
              >
                {t(key === "site.logo" ? "media.settingLogo" : "media.settingIcon")}
              </Link>
            ) : (
              <Link
                to="/appearance/$section"
                params={{ section: "settings" }}
                className="underline underline-offset-2"
              >
                {t("media.settingTheme", { name: key.slice(key.lastIndexOf(".") + 1) })}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {trashed && <p className="text-muted-foreground">{t("media.inUseTrash")}</p>}
    </div>
  );
}

export const MediaRoute = createLazyRoute("/session/media")({ component: MediaLibrary });
