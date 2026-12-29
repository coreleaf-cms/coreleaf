import { useTranslate } from "@coreleaf/admin-ui";
import { normalizeEmbedUrl } from "@coreleaf/schema";
import { api } from "@coreleaf/sdk";
import { useQuery } from "@tanstack/react-query";
import {
  NodeViewContent,
  type NodeViewProps,
  NodeViewWrapper,
  useEditorState,
} from "@tiptap/react";
import PencilIcon from "lucide-react/icons/pencil";
import Trash2Icon from "lucide-react/icons/trash-2";
import TriangleAlertIcon from "lucide-react/icons/triangle-alert";
import { createContext, useContext } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";

const cn = (...names: (string | false)[]) => names.filter((name) => name !== false).join(" ");

/** What a block asks of its editor: to open the dialog that edits it. */
export const BlockActions = createContext<{
  edit(kind: "image" | "embed" | "block", position: number): void;
} | null>(null);

/** Whether the block is selected, or has the cursor in its caption. */
function useActive({ editor, getPos, node, selected }: NodeViewProps): boolean {
  const inside = useEditorState({
    editor,
    selector: ({ editor }) => {
      const position = getPos();
      if (position === undefined) return false;
      const { from, to } = editor.state.selection;
      return from > position && to < position + node.nodeSize;
    },
  });
  return selected || inside;
}

/** Edit and remove, shown while the block is selected. */
function Actions({
  edit,
  remove,
}: {
  edit: { label: string; run(): void };
  remove: { label: string; run(): void };
}) {
  const button =
    "inline-flex size-8 items-center justify-center rounded-md bg-surface text-foreground shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <div className="absolute top-2 right-2 flex gap-1">
      <button
        type="button"
        className={button}
        aria-label={edit.label}
        title={edit.label}
        onClick={edit.run}
      >
        <PencilIcon className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        className={button}
        aria-label={remove.label}
        title={remove.label}
        onClick={remove.run}
      >
        <Trash2Icon className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** Selects the block with the pointer, as ProseMirror does not for a block with content. */
const selectOnPointer = (props: NodeViewProps) => (event: { target: EventTarget }) => {
  if (event.target instanceof Element && event.target.closest("button") !== null) return;
  const position = props.getPos();
  if (position !== undefined) props.editor.commands.setNodeSelection(position);
};

/** An image of the library: the picture, its alternative text below, then its caption. */
export function ImageView(props: NodeViewProps) {
  const { node, deleteNode, getPos } = props;
  const t = useTranslate(coreMessages);
  const actions = useContext(BlockActions);
  const active = useActive(props);
  const media = String(node.attrs["media"]);
  const alt = node.attrs["alt"] as string | null;
  const item = useQuery({
    queryKey: ["media", media],
    queryFn: () => cms.request(api.media.get, { params: { id: media } }),
    staleTime: 60_000,
  });
  const edit = () => {
    const position = getPos();
    if (position !== undefined) actions?.edit("image", position);
  };
  return (
    <NodeViewWrapper className={cn("cms-block", active && "is-active")} data-block="image">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the pointer selects the block; the keyboard does through the editor. */}
      <div
        contentEditable={false}
        className="flex flex-col gap-2"
        onMouseDown={selectOnPointer(props)}
      >
        <div className="relative">
          {item.data !== undefined ? (
            <img src={item.data.url} alt={alt ?? ""} className="mx-auto max-h-96 rounded-sm" />
          ) : (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {item.isError ? t("editor.imageMissing") : t("form.loading")}
            </p>
          )}
          {active && (
            <Actions
              edit={{ label: t("editor.editImage"), run: edit }}
              remove={{ label: t("editor.removeImage"), run: deleteNode }}
            />
          )}
        </div>
        {alt === null ? (
          // Until it is described: in a draft a reminder, when publishing an error.
          <button
            type="button"
            className="inline-flex items-center gap-1 self-start rounded-sm px-1 text-xs font-medium text-danger hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={edit}
          >
            <TriangleAlertIcon className="size-3.5" aria-hidden />
            {t("editor.altMissing")}
          </button>
        ) : (
          <p className="text-xs text-muted-foreground">
            {alt === "" ? t("editor.decorative") : t("editor.altShown", { alt })}
          </p>
        )}
      </div>
      <NodeViewContent
        className={cn("cms-caption", node.content.size === 0 && "is-empty")}
        data-placeholder={t("editor.caption")}
      />
    </NodeViewWrapper>
  );
}

/** A video, with its provider's player and its address below; the admin's `frame-src` allows only those. */
export function EmbedView(props: NodeViewProps) {
  const { node, deleteNode, getPos, selected } = props;
  const t = useTranslate(coreMessages);
  const actions = useContext(BlockActions);
  const url = String(node.attrs["url"]);
  const embed = normalizeEmbedUrl(url);
  return (
    <NodeViewWrapper className={cn("cms-block", selected && "is-active")} data-block="embed">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the pointer selects the block; the keyboard does through the editor. */}
      <div
        contentEditable={false}
        className="relative flex flex-col gap-2"
        onMouseDown={selectOnPointer(props)}
      >
        {embed !== null && (
          <iframe
            src={embed.playerUrl}
            title={t("editor.player", { url: embed.url })}
            className="aspect-video w-full rounded-sm bg-muted"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
            allow="fullscreen; encrypted-media; picture-in-picture"
            // The admin sends `same-origin`; YouTube refuses to play without a referrer.
            referrerPolicy="strict-origin-when-cross-origin"
          />
        )}
        <p className="truncate text-xs text-muted-foreground">{url}</p>
        {selected && (
          <Actions
            edit={{
              label: t("editor.editVideo"),
              run: () => {
                const position = getPos();
                if (position !== undefined) actions?.edit("embed", position);
              },
            }}
            remove={{ label: t("editor.removeVideo"), run: deleteNode }}
          />
        )}
      </div>
    </NodeViewWrapper>
  );
}
