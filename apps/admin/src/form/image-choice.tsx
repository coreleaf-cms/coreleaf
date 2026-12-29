import { Button, Dialog, DialogContent, useTranslate } from "@coreleaf/admin-ui";
import { api } from "@coreleaf/sdk";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { cms } from "../client.ts";
import { ChooseImage } from "../media/choose-image.tsx";
import { coreMessages } from "../messages.ts";

/**
 * One image of the library, shown as a thumbnail, with "Choose image" and
 * "Remove"; the dialog also uploads.
 */
export function ImageChoice({
  value,
  onChange,
  onBlur,
  describedBy,
  invalid,
  id,
  labelledBy,
}: {
  value: unknown;
  onChange(value: string | null): void;
  onBlur(): void;
  describedBy?: string | undefined;
  invalid: boolean;
  /** The choose button's id, for the field's label. */
  id?: string | undefined;
  /**
   * The id of the field's label: the button is named by it and its own text
   * ("Logo Choose image"), so two image fields on a screen are told apart.
   */
  labelledBy?: string | undefined;
}) {
  const t = useTranslate(coreMessages);
  const [choosing, setChoosing] = useState(false);
  const media = typeof value === "string" && value !== "" ? value : null;
  const item = useQuery({
    queryKey: ["media", "item", media],
    queryFn: () => cms.request(api.media.get, { params: { id: media ?? "" } }),
    enabled: media !== null,
    staleTime: 60_000,
  });
  const aria = {
    ...(describedBy !== undefined && { "aria-describedby": describedBy }),
    ...(invalid && { "aria-invalid": true as const }),
  };
  return (
    <div className="flex flex-col gap-2">
      {media !== null &&
        (item.data !== undefined ? (
          <img
            src={item.data.url}
            alt={
              item.data.alt !== null && item.data.alt !== "" ? item.data.alt : item.data.filename
            }
            className="aspect-video w-full rounded-md border border-border bg-muted object-cover"
          />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center rounded-md border border-border bg-muted text-xs text-muted-foreground">
            {item.isError ? t("form.notAvailable", { value: media }) : t("form.loading")}
          </div>
        ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          {...aria}
          {...(id !== undefined && { id })}
          {...(id !== undefined &&
            labelledBy !== undefined && { "aria-labelledby": `${labelledBy} ${id}` })}
          onClick={() => setChoosing(true)}
        >
          {media === null ? t("form.chooseImage") : t("form.changeImage")}
        </Button>
        {media !== null && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onChange(null);
              onBlur();
            }}
          >
            {t("form.removeImage")}
          </Button>
        )}
      </div>
      {choosing && (
        <Dialog open onOpenChange={(open) => !open && setChoosing(false)}>
          <DialogContent className="max-w-2xl">
            <ChooseImage
              onChoose={(chosen) => {
                onChange(chosen);
                setChoosing(false);
                onBlur();
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
