import { Button, useFormat, useTranslate } from "@coreleaf/admin-ui";
import { useRef } from "react";
import { coreMessages } from "../messages.ts";
import type { UploadItem } from "./upload-queue.ts";

/** A button that opens the file picker; `accept` narrows it, as for images. */
export function UploadButton({
  label,
  multiple = false,
  accept,
  onFiles,
}: {
  label: string;
  multiple?: boolean;
  accept?: string;
  onFiles(files: FileList): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" size="sm" onClick={() => input.current?.click()}>
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        multiple={multiple}
        {...(accept !== undefined && { accept })}
        aria-label={label}
        onChange={(event) => {
          if (event.target.files !== null) onFiles(event.target.files);
          event.target.value = "";
        }}
      />
    </>
  );
}

/** The uploads of this visit: waiting, with their progress, done or failed. */
export function UploadList({ items, onClear }: { items: readonly UploadItem[]; onClear(): void }) {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  if (items.length === 0) return null;
  const finished = items.some((item) => item.status === "done" || item.status === "failed");
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t("media.uploads")}</h2>
        {finished && (
          <Button type="button" variant="ghost" size="sm" onClick={onClear}>
            {t("media.clearFinished")}
          </Button>
        )}
      </div>
      <ul aria-label={t("media.uploads")} className="flex flex-col gap-1">
        {items.map((item) => (
          <li key={item.id} aria-label={item.name} className="flex items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            {item.status === "uploading" && (
              <progress className="w-32" max={1} value={item.progress} aria-label={item.name} />
            )}
            <span
              className={item.status === "failed" ? "text-danger" : "text-muted-foreground"}
              role={item.status === "failed" ? "alert" : undefined}
            >
              {item.status === "queued" && t("media.queued")}
              {item.status === "uploading" &&
                t("media.uploading", {
                  percent: format.number(item.progress, { style: "percent" }),
                })}
              {item.status === "done" && t("media.uploaded")}
              {item.status === "failed" && t("media.uploadFailed", { error: item.error ?? "" })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
