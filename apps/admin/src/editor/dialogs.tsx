import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  useTranslate,
} from "@coreleaf/admin-ui";
import { cleanHref } from "@coreleaf/editor";
import { normalizeEmbedUrl } from "@coreleaf/schema";
import { api } from "@coreleaf/sdk";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { cms } from "../client.ts";
import { ChooseImage } from "../media/choose-image.tsx";
import { coreMessages } from "../messages.ts";

/**
 * One address typed into a dialog. No `<form>`: the dialog is inside the
 * entry's form in React's tree, and its events would reach it.
 */
function AddressDialog({
  title,
  description,
  label,
  initial,
  submit,
  onClose,
  accept,
  invalid,
  remove,
}: {
  title: string;
  description: string;
  label: string;
  initial: string;
  submit: string;
  onClose(): void;
  /** Returns `false` when the address is not allowed. */
  accept(value: string): boolean;
  invalid: string;
  remove?: { label: string; run(): void } | undefined;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const [value, setValue] = useState(initial);
  const [refused, setRefused] = useState(false);
  const send = () => {
    if (accept(value)) onClose();
    else setRefused(true);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <div className="flex flex-col gap-2">
          <label htmlFor={id} className="text-sm font-medium">
            {label}
          </label>
          <Input
            id={id}
            value={value}
            autoComplete="off"
            {...(refused && { "aria-invalid": true, "aria-describedby": `${id}-error` })}
            onChange={(e) => {
              setValue(e.target.value);
              setRefused(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              send();
            }}
          />
          {refused && (
            <p id={`${id}-error`} className="text-sm text-danger">
              {invalid}
            </p>
          )}
        </div>
        <DialogFooter>
          {remove !== undefined && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                remove.run();
                onClose();
              }}
            >
              {remove.label}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("editor.cancel")}
          </Button>
          <Button type="button" onClick={send}>
            {submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LinkDialog({
  href,
  onClose,
  onLink,
  onUnlink,
}: {
  /** The link under the cursor, or `""`. */
  href: string;
  onClose(): void;
  onLink(href: string): void;
  onUnlink(): void;
}) {
  const t = useTranslate(coreMessages);
  return (
    <AddressDialog
      title={t("editor.link")}
      description={t("editor.linkHelp")}
      label={t("editor.address")}
      initial={href}
      submit={t("editor.apply")}
      onClose={onClose}
      invalid={t("issue.invalidLink")}
      remove={href === "" ? undefined : { label: t("editor.unlink"), run: onUnlink }}
      accept={(value) => {
        const clean = cleanHref(value);
        if (clean !== null) onLink(clean);
        return clean !== null;
      }}
    />
  );
}

export function EmbedDialog({
  initial = "",
  onClose,
  onEmbed,
}: {
  /** The video being edited; none when inserting one. */
  initial?: string;
  onClose(): void;
  onEmbed(url: string): void;
}) {
  const t = useTranslate(coreMessages);
  return (
    <AddressDialog
      title={t("editor.video")}
      description={t("editor.videoHelp")}
      label={t("editor.address")}
      initial={initial}
      submit={initial === "" ? t("editor.insert") : t("editor.apply")}
      onClose={onClose}
      invalid={t("issue.invalidEmbed")}
      accept={(value) => {
        const embed = normalizeEmbedUrl(value.trim());
        if (embed !== null) onEmbed(embed.url);
        return embed !== null;
      }}
    />
  );
}

export interface ImageValue {
  media: string;
  /** `null` not described yet, `""` decorative. */
  alt: string | null;
}

/**
 * An image: chosen from the library (uploading is the library's job, task 7),
 * then described. The same dialog inserts an image and edits one, which opens
 * on its description.
 */
export function ImageDialog({
  initial,
  onClose,
  onDone,
}: {
  /** The image being edited; none when inserting one. */
  initial?: ImageValue | undefined;
  onClose(): void;
  onDone(value: ImageValue): void;
}) {
  const [chosen, setChosen] = useState<ImageValue | null>(initial ?? null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={chosen === null ? "max-w-2xl" : undefined}>
        {chosen === null ? (
          <ChooseImage
            onChoose={(media, libraryAlt) =>
              // The library's description, unless this image already has one.
              setChosen({ media, alt: initial?.alt ?? libraryAlt })
            }
          />
        ) : (
          <DescribeImage
            value={chosen}
            editing={initial !== undefined}
            onChange={() => setChosen(null)}
            onClose={onClose}
            onDone={(value) => {
              onDone(value);
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The alternative text, or "decorative" (`alt=""`); left empty, it is still to fill in (`null`). */
function DescribeImage({
  value,
  editing,
  onChange,
  onClose,
  onDone,
}: {
  value: ImageValue;
  editing: boolean;
  onChange(): void;
  onClose(): void;
  onDone(value: ImageValue): void;
}) {
  const t = useTranslate(coreMessages);
  const id = useId();
  const [text, setText] = useState(value.alt ?? "");
  const [decorative, setDecorative] = useState(value.alt === "");
  const item = useQuery({
    queryKey: ["media", value.media],
    queryFn: () => cms.request(api.media.get, { params: { id: value.media } }),
    staleTime: 60_000,
  });
  const done = () =>
    onDone({ media: value.media, alt: decorative ? "" : text.trim() === "" ? null : text.trim() });
  return (
    <>
      <DialogTitle>{t("editor.describeImage")}</DialogTitle>
      <DialogDescription>{t("editor.altHelp")}</DialogDescription>
      {item.data !== undefined && (
        <img src={item.data.url} alt="" className="max-h-48 self-center rounded-sm" />
      )}
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-alt`} className="text-sm font-medium">
          {t("editor.alt")}
        </label>
        <Input
          id={`${id}-alt`}
          value={decorative ? "" : text}
          disabled={decorative}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            done();
          }}
        />
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={decorative}
            aria-describedby={`${id}-decorative`}
            onChange={(e) => setDecorative(e.target.checked)}
          />
          <span className="flex flex-col">
            {t("editor.decorative")}
            <span id={`${id}-decorative`} className="text-xs text-muted-foreground">
              {t("editor.decorativeHelp")}
            </span>
          </span>
        </label>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onChange}>
          {t("editor.changeImage")}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t("editor.cancel")}
        </Button>
        <Button type="button" onClick={done}>
          {editing ? t("editor.apply") : t("editor.insert")}
        </Button>
      </DialogFooter>
    </>
  );
}
