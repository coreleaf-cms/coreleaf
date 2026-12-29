import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  themeLabel,
  useLocale,
  useTranslate,
} from "@coreleaf/admin-ui";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import LockIcon from "lucide-react/icons/lock";
import PencilIcon from "lucide-react/icons/pencil";
import Trash2Icon from "lucide-react/icons/trash-2";
import { createContext, useContext, useMemo } from "react";
import { FormErrors, GeneratedFields } from "../form/fields.tsx";
import { GeneratedFormContext, useGeneratedForm } from "../form/use-generated-form.ts";
import { coreMessages } from "../messages.ts";
import { PluginBlockEditor, useBlockEditor } from "../plugin-admin/block-editor.tsx";
import { BlockActions } from "./node-views.tsx";
import { attrsOf, blockFields, type EditorBlock, formValuesOf } from "./plugin-blocks.ts";

/** The installed plugins' blocks, by type, for their views (ADR 0036). */
export const PluginBlocks = createContext<ReadonlyMap<string, EditorBlock>>(new Map());

const button =
  "inline-flex size-8 items-center justify-center rounded-md bg-surface text-foreground shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";

/**
 * A plugin's block: its name and what its attrs say. While its plugin runs it
 * is edited with a form; otherwise it is locked, kept in the document and not
 * shown on the site.
 */
export function PluginBlockView({ node, deleteNode, getPos, selected }: NodeViewProps) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const actions = useContext(BlockActions);
  const found = useContext(PluginBlocks).get(node.type.name);
  const name = found === undefined ? node.type.name : themeLabel(found.block.label, locale);
  const plugin =
    found === undefined ? "" : themeLabel(found.plugin.label, locale) || found.plugin.plugin;
  const running = found?.plugin.running === true;
  const summary = Object.values(node.attrs).find(
    (value): value is string => typeof value === "string" && value.trim() !== "",
  );
  return (
    <NodeViewWrapper
      className={`cms-block cms-plugin-block${selected ? " is-active" : ""}`}
      data-block={node.type.name}
    >
      <div
        contentEditable={false}
        className="relative flex flex-col gap-1 rounded-sm border border-dashed border-border p-3"
      >
        <p className="flex items-center gap-2 text-sm font-medium">
          {!running && <LockIcon className="size-4" aria-hidden />}
          {name}
          <span className="text-xs font-normal text-muted-foreground">{plugin}</span>
        </p>
        {running ? (
          summary !== undefined && <p className="truncate text-sm">{summary}</p>
        ) : (
          <p className="text-sm text-muted-foreground">{t("editor.blockLocked", { plugin })}</p>
        )}
        {selected && (
          <div className="absolute top-2 right-2 flex gap-1">
            {running && (
              <button
                type="button"
                className={button}
                aria-label={t("editor.editBlock", { name })}
                title={t("editor.editBlock", { name })}
                onClick={() => {
                  const position = getPos();
                  if (position !== undefined) actions?.edit("block", position);
                }}
              >
                <PencilIcon className="size-4" aria-hidden />
              </button>
            )}
            <button
              type="button"
              className={button}
              aria-label={t("editor.removeBlock", { name })}
              title={t("editor.removeBlock", { name })}
              onClick={deleteNode}
            >
              <Trash2Icon className="size-4" aria-hidden />
            </button>
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

/**
 * A block's attrs, with the form generated from their declaration. Checked
 * as a draft: what publishing asks for is checked when the entry is published.
 * No `<form>`: the dialog is inside the entry's form in React's tree.
 */
export function BlockDialog({
  block,
  attrs,
  inserting,
  onClose,
  onDone,
}: {
  block: EditorBlock;
  attrs: Record<string, unknown>;
  inserting: boolean;
  onClose(): void;
  onDone(attrs: Record<string, unknown>): void;
}) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const fields = useMemo(
    () =>
      blockFields(block.block, locale, {
        alt: t("editor.alt"),
        decorative: t("editor.decorative"),
      }),
    [block, locale, t],
  );
  const [initial] = useMemo(() => [formValuesOf(block.block, attrs)], [block, attrs]);
  const form = useGeneratedForm(fields, initial);
  const description = block.block.description;
  // A plugin's own editor, if it gives one; the generated form if not, or if it fails.
  const editor = useBlockEditor(block.type);
  const generic = <GeneratedFields />;
  const apply = () =>
    void form.submit("draft", async (values) => {
      onDone(attrsOf(block.block, values));
      onClose();
    });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{themeLabel(block.block.label, locale)}</DialogTitle>
        <DialogDescription>
          {description === undefined
            ? themeLabel(block.plugin.label, locale)
            : themeLabel(description, locale)}
        </DialogDescription>
        <GeneratedFormContext.Provider value={form}>
          <FormErrors />
          {editor === undefined ? (
            generic
          ) : (
            <PluginBlockEditor url={editor} block={block} form={form} generic={generic} />
          )}
        </GeneratedFormContext.Provider>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("editor.cancel")}
          </Button>
          <Button type="button" onClick={apply}>
            {inserting ? t("editor.insert") : t("editor.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
