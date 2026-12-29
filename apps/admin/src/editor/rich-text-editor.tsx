import { Button, themeLabel, useLocale, useTranslate } from "@coreleaf/admin-ui";
import { createExtensions, toDocument, toEditorContent } from "@coreleaf/editor";
import { type ContentDocument, type ContentRegistry, foldForSearch } from "@coreleaf/schema";
import { blocksApi } from "@coreleaf/sdk";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cms } from "../client.ts";
import { sameValue } from "../form/merge.ts";
import { coreMessages } from "../messages.ts";
import { fieldValue, loadValue, textOf } from "./content.ts";
import { EmbedDialog, ImageDialog, LinkDialog } from "./dialogs.tsx";
import { insertBlock } from "./insert.ts";
import { BlockActions, EmbedView, ImageView } from "./node-views.tsx";
import { BlockDialog, PluginBlocks, PluginBlockView } from "./plugin-block-view.tsx";
import { blockSpecs, type EditorBlock, editorBlocks, registryWith } from "./plugin-blocks.ts";
import { nodeIndices, positionOf } from "./positions.ts";
import { currentPlatform, isApple, isModK } from "./shortcuts.ts";
import { createSlashMenu, type SlashItem, SlashList } from "./slash-menu.tsx";
import { type Dialog, EditorToolbar } from "./toolbar.tsx";
import "./editor.css";

// The rich text field (ADR 0022). Loaded lazily, with Tiptap and the registry.

/** The blocks of installed plugins (ADR 0036): read once, shared by every rich text field. */
const blocksQuery = {
  queryKey: ["blocks"],
  queryFn: () => cms.request(blocksApi.list),
  staleTime: Number.POSITIVE_INFINITY,
};

/** The registry's extensions, with the admin's views of images, videos and plugins' blocks. */
const extensionsWith = (
  registry: ContentRegistry,
  blocks: ReadonlyMap<string, EditorBlock>,
  onImagesDropped: (count: number) => void,
  placeholder: string,
) =>
  createExtensions(registry, { onImagesDropped, placeholder, blocks: blockSpecs(blocks) }).map(
    (extension) => {
      if (extension.name === "image") {
        return extension.extend({ addNodeView: () => ReactNodeViewRenderer(ImageView) });
      }
      if (extension.name === "embed") {
        return extension.extend({ addNodeView: () => ReactNodeViewRenderer(EmbedView) });
      }
      if (blocks.has(extension.name)) {
        return extension.extend({ addNodeView: () => ReactNodeViewRenderer(PluginBlockView) });
      }
      return extension;
    },
  );

export interface RichTextEditorProps {
  id: string;
  label: string;
  describedBy: string | undefined;
  invalid: boolean;
  value: unknown;
  onChange(value: ContentDocument | null): void;
  onBlur(): void;
  /** Whether the field must be left out of what the form sends. */
  onWithhold(withheld: boolean): void;
  /**
   * The paths, inside the document, of the images whose alternative text is
   * missing after a check (`content.3.attrs.alt`, joined by `|`): the editor
   * goes to the first and opens its dialog.
   */
  missingAlt?: string;
}

export default function RichTextEditor(props: RichTextEditorProps) {
  const { data } = useSuspenseQuery(blocksQuery);
  const registry = registryWith(data.plugins);
  const blocks = useMemo(() => editorBlocks(data.plugins), [data.plugins]);
  const loaded = loadValue(registry, props.value);
  const unknown = loaded.kind === "unknown";
  const { onWithhold } = props;
  useEffect(() => {
    onWithhold(unknown);
    return () => onWithhold(false);
  }, [unknown, onWithhold]);
  if (loaded.kind === "unknown") return <UnknownDocument value={props.value} />;
  return (
    <Editable
      // Other blocks are another schema: the editor starts again.
      key={JSON.stringify([...blocks.keys()])}
      {...props}
      registry={registry}
      blocks={blocks}
      document={loaded.document}
    />
  );
}

/** Shown, never opened: opening it would drop what the editor does not know. */
function UnknownDocument({ value }: { value: unknown }) {
  const t = useTranslate(coreMessages);
  const preview = textOf(value).trim();
  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed border-border p-3">
      <p className="text-sm font-medium">{t("editor.unknown")}</p>
      {preview !== "" && <p className="line-clamp-6 text-sm">{preview}</p>}
    </div>
  );
}

/** The dialog open, and the block it edits (none: it inserts one). */
type Open =
  | { kind: Dialog; position?: number }
  /** A plugin's block, by type: inserted when it has no position. */
  | { kind: "block"; type: string; position?: number }
  | null;

const apple = isApple(currentPlatform());

/** An empty document has nowhere to type: it opens with an empty paragraph. */
const editorContent = (value: ContentDocument | null) =>
  value === null || value.content.length === 0
    ? { type: "doc", content: [{ type: "paragraph" }] }
    : toEditorContent(value);

function Editable({
  id,
  label,
  describedBy,
  invalid,
  document,
  onChange,
  onBlur,
  missingAlt = "",
  registry,
  blocks,
}: RichTextEditorProps & {
  document: ContentDocument | null;
  registry: ContentRegistry;
  blocks: ReadonlyMap<string, EditorBlock>;
}) {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const [open, setOpen] = useState<Open>(null);
  const [notPasted, setNotPasted] = useState(0);

  // The extensions are made once; what they call must see the latest render.
  const handlers = useRef({ onChange, onBlur, t, locale });
  handlers.current = { onChange, onBlur, t, locale };

  const [menu] = useState(() =>
    createSlashMenu((query) => {
      const needle = foldForSearch(query);
      const { t, locale } = handlers.current;
      return [
        ...slashItems(t, (kind) => setOpen({ kind })),
        // A running plugin's blocks: a locked one is kept, never inserted.
        ...[...blocks.values()]
          .filter((block) => block.plugin.running)
          .map((block) => ({
            id: block.type,
            label: themeLabel(block.block.label, locale),
            run: () => setOpen({ kind: "block", type: block.type }),
          })),
      ].filter((item) => foldForSearch(item.label).includes(needle));
    }),
  );

  // Each paste replaces the notice of the one before.
  const [extensions] = useState(() =>
    extensionsWith(registry, blocks, (count) => setNotPasted(count), t("editor.placeholder")),
  );

  const editor = useEditor({
    extensions: [...extensions, menu.extension],
    content: editorContent(document),
    injectCSS: false,
    editorProps: {
      attributes: { id, role: "textbox", "aria-multiline": "true", "aria-label": label },
      // Inside the editor ⌘K (Ctrl+K) is always the link, and only there: a
      // browser's own Ctrl+K, or a command palette of the admin, keep it elsewhere.
      handleKeyDown: (_view, event) => {
        if (!isModK(event, apple)) return false;
        event.preventDefault();
        setOpen({ kind: "link" });
        return true;
      },
    },
    // Only real edits: opening a document leaves the form as it was.
    onUpdate: ({ editor }) => handlers.current.onChange(fieldValue(toDocument(editor.getJSON()))),
    onBlur: () => handlers.current.onBlur(),
  });

  // A value from outside (after a save, a restored revision) replaces the
  // content. Only when the value changes: a render with the one the editor
  // started from must not put it back.
  // Compared as the editor writes them: `content: []` and no `content` are the
  // same document.
  useEffect(() => {
    const sync = () => {
      const mine = fieldValue(toDocument(editor.getJSON()));
      const theirs =
        document === null
          ? null
          : fieldValue(toDocument(editor.schema.nodeFromJSON(editorContent(document)).toJSON()));
      if (sameValue(mine, theirs)) return;
      editor.commands.setContent(editorContent(document), { emitUpdate: false });
    };
    // Before it is mounted the editor has no commands; it opens with `document` anyway.
    if (editor.isInitialized) sync();
    else editor.on("create", sync);
    return () => {
      editor.off("create", sync);
    };
  }, [editor, document]);

  useEffect(() => {
    const apply = () => {
      const element = editor.view.dom;
      if (describedBy === undefined) element.removeAttribute("aria-describedby");
      else element.setAttribute("aria-describedby", describedBy);
      if (invalid) element.setAttribute("aria-invalid", "true");
      else element.removeAttribute("aria-invalid");
    };
    // The view does not exist until the editor is mounted.
    if (editor.isInitialized) apply();
    else editor.on("create", apply);
    return () => {
      editor.off("create", apply);
    };
  }, [editor, describedBy, invalid]);

  // A check found images without alternative text: the first one's dialog opens.
  useEffect(() => {
    const first = missingAlt.split("|")[0] ?? "";
    if (first === "") return;
    const position = positionOf(editor.state.doc, nodeIndices(first));
    if (position === null || editor.state.doc.nodeAt(position)?.type.name !== "image") return;
    editor.chain().setNodeSelection(position).scrollIntoView().run();
    setOpen({ kind: "image", position });
  }, [editor, missingAlt]);

  const [blockActions] = useState(() => ({
    edit: (kind: "image" | "embed" | "block", position: number) => {
      if (kind !== "block") {
        setOpen({ kind, position });
        return;
      }
      const type = editor.state.doc.nodeAt(position)?.type.name;
      if (type !== undefined) setOpen({ kind: "block", type, position });
    },
  }));
  const nodeAt = (position: number | undefined) =>
    position === undefined ? null : editor.state.doc.nodeAt(position);
  /** Changes the attributes of the block at `position`, or inserts a new one. */
  const save = (type: string, position: number | undefined, attrs: object) => {
    const node = nodeAt(position);
    if (position === undefined || node === null || node.type.name !== type) {
      insertBlock(editor, { type, attrs });
      return;
    }
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        tr.setNodeMarkup(position, undefined, { ...node.attrs, ...attrs });
        return true;
      })
      .setNodeSelection(position)
      .run();
  };
  const editing = open?.position === undefined ? null : nodeAt(open.position);

  const href = () => String(editor.getAttributes("link")["href"] ?? "");

  return (
    <div className="cms-editor rounded-md border border-border bg-surface">
      <EditorToolbar
        editor={editor}
        onOpen={(kind) => setOpen({ kind })}
        blocks={[...blocks.values()]
          .filter((block) => block.plugin.running)
          .map((block) => ({
            id: block.type,
            label: themeLabel(block.block.label, locale),
            run: () => setOpen({ kind: "block", type: block.type }),
          }))}
      />
      <BlockActions.Provider value={blockActions}>
        <PluginBlocks.Provider value={blocks}>
          <EditorContent editor={editor} className="cms-editor-content" />
        </PluginBlocks.Provider>
      </BlockActions.Provider>
      {notPasted > 0 && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 border-t border-border p-2 text-sm"
        >
          <span>{t("editor.imagesNotPasted", { count: notPasted })}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setNotPasted(0)}>
            {t("editor.dismiss")}
          </Button>
        </div>
      )}
      <SlashList
        menu={menu}
        editor={editor}
        label={t("editor.insertMenu")}
        empty={t("editor.noBlocks")}
      />
      {open?.kind === "link" && (
        <LinkDialog
          href={href()}
          onClose={() => setOpen(null)}
          onLink={(next) => {
            const chain = editor.chain().focus();
            if (editor.state.selection.empty && href() === "") {
              chain
                .insertContent({
                  type: "text",
                  text: next,
                  marks: [{ type: "link", attrs: { href: next } }],
                })
                .run();
            } else {
              chain.extendMarkRange("link").setMark("link", { href: next }).run();
            }
          }}
          onUnlink={() => editor.chain().focus().extendMarkRange("link").unsetMark("link").run()}
        />
      )}
      {open?.kind === "image" && (
        <ImageDialog
          initial={
            editing?.type.name === "image"
              ? {
                  media: String(editing.attrs["media"]),
                  alt: editing.attrs["alt"] as string | null,
                }
              : undefined
          }
          onClose={() => setOpen(null)}
          onDone={(value) => save("image", open.position, value)}
        />
      )}
      {open?.kind === "block" && blocks.has(open.type) && (
        <BlockDialog
          block={blocks.get(open.type) as EditorBlock}
          attrs={editing?.type.name === open.type ? editing.attrs : {}}
          inserting={editing?.type.name !== open.type}
          onClose={() => setOpen(null)}
          onDone={(attrs) => {
            const type = open.type;
            const position = open.position;
            // Every declared attr: those left empty are cleared.
            const declared = blocks.get(type)?.block.attrs ?? [];
            const all = Object.fromEntries(
              declared.map((attr) => [attr.name, attrs[attr.name] ?? null]),
            );
            save(type, position, all);
          }}
        />
      )}
      {open?.kind === "embed" && (
        <EmbedDialog
          initial={editing?.type.name === "embed" ? String(editing.attrs["url"]) : ""}
          onClose={() => setOpen(null)}
          onEmbed={(url) => save("embed", open.position, { url })}
        />
      )}
    </div>
  );
}

type T = ReturnType<typeof useTranslate<(typeof coreMessages)["catalogs"]["en"]>>;

/** What `/` can insert. */
function slashItems(t: T, open: (dialog: Dialog) => void): SlashItem[] {
  const block = (id: string, label: string, run: (editor: Editor) => void) => ({ id, label, run });
  const heading = (level: 2 | 3 | 4) =>
    block(`heading${level}`, t("editor.heading", { level }), (e) =>
      e.chain().focus().setNode("heading", { level }).run(),
    );
  return [
    block("paragraph", t("editor.paragraph"), (e) => e.chain().focus().setNode("paragraph").run()),
    heading(2),
    heading(3),
    heading(4),
    block("bulletList", t("editor.bulletList"), (e) => e.chain().focus().toggleBulletList().run()),
    block("orderedList", t("editor.orderedList"), (e) =>
      e.chain().focus().toggleOrderedList().run(),
    ),
    block("blockquote", t("editor.quote"), (e) => e.chain().focus().toggleBlockquote().run()),
    block("codeBlock", t("editor.code"), (e) => e.chain().focus().toggleCodeBlock().run()),
    block("horizontalRule", t("editor.rule"), (e) => e.chain().focus().setHorizontalRule().run()),
    block("image", t("editor.image"), () => open("image")),
    block("embed", t("editor.video"), () => open("embed")),
  ];
}
