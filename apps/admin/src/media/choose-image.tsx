import { Button, DialogDescription, DialogTitle, useTranslate } from "@coreleaf/admin-ui";
import { api } from "@coreleaf/sdk";
import { useInfiniteQuery } from "@tanstack/react-query";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { UploadButton, UploadList } from "./upload-ui.tsx";
import { useUploads } from "./use-uploads.ts";

const PAGE = 24;

/**
 * The images of the media library as thumbnails, newest first, inside a
 * dialog, shared by the editor and the image fields. An image uploaded here
 * joins the list once it is stored.
 */
export function ChooseImage({ onChoose }: { onChoose(media: string, alt: string | null): void }) {
  const t = useTranslate(coreMessages);
  const uploads = useUploads();
  const pages = useInfiniteQuery({
    queryKey: ["media", "images"],
    queryFn: ({ pageParam }) =>
      cms.request(api.media.list, { query: { mime: "image/", limit: PAGE, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.length * PAGE;
      return loaded < last.total ? loaded : undefined;
    },
  });
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <DialogTitle>{t("editor.chooseImage")}</DialogTitle>
      <DialogDescription>{t("editor.chooseImageHelp")}</DialogDescription>
      <div>
        <UploadButton label={t("media.uploadImage")} accept="image/*" onFiles={uploads.add} />
      </div>
      <UploadList items={uploads.items} onClear={uploads.clearFinished} />
      {pages.isPending && <p className="text-sm">{t("form.loading")}</p>}
      {pages.isSuccess && items.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("editor.noImages")}</p>
      )}
      <ul className="grid max-h-96 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="flex w-full flex-col gap-1 rounded-md border border-border p-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => onChoose(item.id, item.alt === "" ? null : item.alt)}
            >
              <img src={item.url} alt="" className="aspect-square w-full object-cover" />
              <span className="truncate text-xs">{item.filename}</span>
            </button>
          </li>
        ))}
      </ul>
      {pages.hasNextPage && (
        <Button type="button" variant="ghost" size="sm" onClick={() => void pages.fetchNextPage()}>
          {t("form.showMore")}
        </Button>
      )}
    </>
  );
}
