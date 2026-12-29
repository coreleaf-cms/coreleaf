import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Toolbar,
  ToolbarButton,
  ToolbarSeparator,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useTranslate,
} from "@coreleaf/admin-ui";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import BlocksIcon from "lucide-react/icons/blocks";
import BoldIcon from "lucide-react/icons/bold";
import ChevronDownIcon from "lucide-react/icons/chevron-down";
import CodeIcon from "lucide-react/icons/code-xml";
import ImageIcon from "lucide-react/icons/image";
import ItalicIcon from "lucide-react/icons/italic";
import LinkIcon from "lucide-react/icons/link";
import ListIcon from "lucide-react/icons/list";
import ListOrderedIcon from "lucide-react/icons/list-ordered";
import MinusIcon from "lucide-react/icons/minus";
import PlusIcon from "lucide-react/icons/plus";
import QuoteIcon from "lucide-react/icons/quote";
import VideoIcon from "lucide-react/icons/video";
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { coreMessages } from "../messages.ts";
import { ariaShortcut, currentPlatform, isApple, shortcutLabel } from "./shortcuts.ts";

export type Dialog = "link" | "image" | "embed";

const apple = isApple(currentPlatform());

/** Room for one more button (its width and the gap), before one comes back from "More". */
const SLOT = 40;

type BlockType =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "codeBlock";
const CHOICES = ["paragraph", "heading2", "heading3", "heading4"] as const;

interface Toggle {
  id: "bulletList" | "orderedList" | "blockquote";
  label: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  keys: string;
  run(): void;
}

/** The shortcut of a control, for people and for assistive technology. */
const shortcutProps = (keys: string | undefined) =>
  keys === undefined ? {} : { "aria-keyshortcuts": ariaShortcut(keys, apple) };

function Tip({ label, keys, children }: { label: string; keys?: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        {keys === undefined ? label : `${label} · ${shortcutLabel(keys, apple)}`}
      </TooltipContent>
    </Tooltip>
  );
}

/** The pointer leaves the focus in the editor: typing goes on at once. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

/**
 * The editor's toolbar (ADR 0022): block type, marks, lists and quote, insert.
 * One row: when it does not fit, the quote, then the numbered list, then the
 * bulleted list move to "More". Nothing else ever does.
 */
export function EditorToolbar({
  editor,
  onOpen,
  blocks = [],
}: {
  editor: Editor;
  onOpen(dialog: Dialog): void;
  /** Running plugins' blocks (ADR 0036), after the core's. */
  blocks?: readonly { id: string; label: string; run(): void }[];
}) {
  const t = useTranslate(coreMessages);
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      link: editor.isActive("link"),
      bulletList: editor.isActive("bulletList"),
      orderedList: editor.isActive("orderedList"),
      blockquote: editor.isActive("blockquote"),
      block: blockTypeOf(editor),
    }),
  });
  const chain = () => editor.chain().focus();

  const blockLabel = (type: BlockType) =>
    type === "paragraph"
      ? t("editor.normalText")
      : type === "codeBlock"
        ? t("editor.code")
        : t("editor.heading", { level: Number(type.slice(-1)) });

  const toggles: Toggle[] = [
    {
      id: "bulletList",
      label: t("editor.bulletList"),
      icon: ListIcon,
      keys: "Mod-Shift-8",
      run: () => chain().toggleBulletList().run(),
    },
    {
      id: "orderedList",
      label: t("editor.orderedList"),
      icon: ListOrderedIcon,
      keys: "Mod-Shift-7",
      run: () => chain().toggleOrderedList().run(),
    },
    {
      id: "blockquote",
      label: t("editor.quote"),
      icon: QuoteIcon,
      keys: "Mod-Shift-b",
      run: () => chain().toggleBlockquote().run(),
    },
  ];

  // How many toggles, from the end, are in "More".
  const frame = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    const element = frame.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the block type's label changes the bar's width.
  useLayoutEffect(() => {
    if (bar.current === null || width === 0) return;
    const spare = width - bar.current.scrollWidth;
    if (spare < 0 && hidden < toggles.length) setHidden(hidden + 1);
    else if (spare >= SLOT && hidden > 0) setHidden(hidden - 1);
  }, [width, hidden, state.block, toggles.length]);
  const shown = toggles.slice(0, toggles.length - hidden);
  const more = toggles.slice(toggles.length - hidden);

  // After choosing in a menu the focus goes back to the text, not to the button.
  const chosen = useRef(false);
  const menuFocus = {
    onCloseAutoFocus: (event: Event) => {
      if (chosen.current) {
        event.preventDefault();
        // A dialog opened from the menu keeps the focus.
        if (globalThis.document.querySelector('[role="dialog"]') === null) editor.view.focus();
      }
      chosen.current = false;
    },
  };
  const choose = (run: () => void) => () => {
    chosen.current = true;
    run();
  };

  return (
    <TooltipProvider>
      <div
        ref={frame}
        className="sticky top-0 z-10 rounded-t-md border-b border-border bg-surface p-1"
      >
        <Toolbar
          ref={bar}
          aria-label={t("editor.toolbar")}
          className="w-fit max-w-full overflow-hidden"
        >
          <DropdownMenu>
            <Tip label={t("editor.blockTypeHint")}>
              <DropdownMenuTrigger asChild>
                <ToolbarButton
                  aria-label={t("editor.blockType", { type: blockLabel(state.block) })}
                  className="justify-between px-2 whitespace-nowrap"
                >
                  {blockLabel(state.block)}
                  <ChevronDownIcon className="size-4" aria-hidden />
                </ToolbarButton>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="start" {...menuFocus}>
              <DropdownMenuRadioGroup value={state.block}>
                {CHOICES.map((type) => (
                  <DropdownMenuRadioItem
                    key={type}
                    value={type}
                    onSelect={choose(() =>
                      type === "paragraph"
                        ? chain().setParagraph().run()
                        : chain()
                            .setHeading({ level: Number(type.slice(-1)) as 2 | 3 | 4 })
                            .run(),
                    )}
                  >
                    <span className="flex-1">{blockLabel(type)}</span>
                    <span className="text-xs text-muted-foreground">
                      {shortcutLabel(
                        type === "paragraph" ? "Mod-Alt-0" : `Mod-Alt-${type.slice(-1)}`,
                        apple,
                      )}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <ToolbarSeparator />
          <Mark
            label={t("editor.bold")}
            keys="Mod-b"
            pressed={state.bold}
            icon={<BoldIcon className="size-4" aria-hidden />}
            run={() => chain().toggleBold().run()}
          />
          <Mark
            label={t("editor.italic")}
            keys="Mod-i"
            pressed={state.italic}
            icon={<ItalicIcon className="size-4" aria-hidden />}
            run={() => chain().toggleItalic().run()}
          />
          <Mark
            label={t("editor.link")}
            keys="Mod-k"
            pressed={state.link}
            icon={<LinkIcon className="size-4" aria-hidden />}
            run={() => onOpen("link")}
          />

          {shown.length > 0 && <ToolbarSeparator />}
          {shown.map((toggle) => (
            <Mark
              key={toggle.id}
              label={toggle.label}
              keys={toggle.keys}
              pressed={state[toggle.id]}
              icon={<toggle.icon className="size-4" aria-hidden />}
              run={toggle.run}
            />
          ))}
          {more.length > 0 && (
            <DropdownMenu>
              <Tip label={t("editor.more")}>
                <DropdownMenuTrigger asChild>
                  <ToolbarButton aria-label={t("editor.more")} className="px-2">
                    {t("editor.more")}
                    <ChevronDownIcon className="size-4" aria-hidden />
                  </ToolbarButton>
                </DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent align="start" {...menuFocus}>
                {more.map((toggle) => (
                  <DropdownMenuCheckboxItem
                    key={toggle.id}
                    checked={state[toggle.id]}
                    onSelect={choose(toggle.run)}
                  >
                    <toggle.icon className="size-4" aria-hidden />
                    <span className="flex-1">{toggle.label}</span>
                    <span className="text-xs text-muted-foreground">
                      {shortcutLabel(toggle.keys, apple)}
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <ToolbarSeparator />
          <DropdownMenu>
            <Tip label={t("editor.insertHint")}>
              <DropdownMenuTrigger asChild>
                <ToolbarButton aria-label={t("editor.insert")} className="px-2">
                  <PlusIcon className="size-4" aria-hidden />
                  {t("editor.insert")}
                  <ChevronDownIcon className="size-4" aria-hidden />
                </ToolbarButton>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="start" {...menuFocus}>
              <DropdownMenuItem onSelect={choose(() => onOpen("image"))}>
                <ImageIcon className="size-4" aria-hidden />
                {t("editor.image")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={choose(() => onOpen("embed"))}>
                <VideoIcon className="size-4" aria-hidden />
                {t("editor.video")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={choose(() => chain().toggleCodeBlock().run())}>
                <CodeIcon className="size-4" aria-hidden />
                <span className="flex-1">{t("editor.code")}</span>
                <span className="text-xs text-muted-foreground">
                  {shortcutLabel("Mod-Alt-c", apple)}
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={choose(() => chain().setHorizontalRule().run())}>
                <MinusIcon className="size-4" aria-hidden />
                {t("editor.rule")}
              </DropdownMenuItem>
              {blocks.map((block) => (
                <DropdownMenuItem key={block.id} onSelect={choose(block.run)}>
                  <BlocksIcon className="size-4" aria-hidden />
                  {block.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </Toolbar>
      </div>
    </TooltipProvider>
  );
}

function Mark({
  label,
  keys,
  pressed,
  icon,
  run,
}: {
  label: string;
  keys: string;
  pressed: boolean;
  icon: ReactNode;
  run(): void;
}) {
  return (
    <Tip label={label} keys={keys}>
      <ToolbarButton
        aria-label={label}
        aria-pressed={pressed}
        {...shortcutProps(keys)}
        onMouseDown={keepFocus}
        onClick={run}
      >
        {icon}
      </ToolbarButton>
    </Tip>
  );
}

function blockTypeOf(editor: Editor): BlockType {
  if (editor.isActive("codeBlock")) return "codeBlock";
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    if (editor.isActive("heading", { level })) return `heading${level}`;
  }
  return "paragraph";
}
