import { type Editor, Extension, type Range } from "@tiptap/core";
import { Suggestion, type SuggestionProps } from "@tiptap/suggestion";
import { useEffect, useId, useSyncExternalStore } from "react";

/** The menu that `/` opens, to insert blocks with the keyboard (task 6). */

export interface SlashItem {
  id: string;
  label: string;
  /** Runs after the typed `/…` is removed. */
  run(editor: Editor): void;
}

interface MenuState {
  items: SlashItem[];
  index: number;
  left: number;
  top: number;
  choose(item: SlashItem): void;
}

/** The state between the editor's plugin and the React menu. */
export function createSlashMenu(items: (query: string) => SlashItem[]) {
  let state: MenuState | null = null;
  const listeners = new Set<() => void>();
  const set = (next: MenuState | null) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const show = (props: SuggestionProps<SlashItem>, index: number) => {
    const rect = props.clientRect?.();
    set({
      items: props.items,
      index: Math.min(index, Math.max(0, props.items.length - 1)),
      left: rect?.left ?? 0,
      top: (rect?.bottom ?? 0) + 4,
      choose: (item) => props.command(item),
    });
  };
  const extension = Extension.create({
    name: "slashMenu",
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem>({
          editor: this.editor,
          char: "/",
          allow: ({ state: editorState, range }) =>
            editorState.doc.resolve(range.from).parent.type.name !== "codeBlock",
          items: ({ query }) => items(query),
          command: ({
            editor,
            range,
            props,
          }: {
            editor: Editor;
            range: Range;
            props: SlashItem;
          }) => {
            editor.chain().focus().deleteRange(range).run();
            props.run(editor);
          },
          render: () => ({
            onStart: (props) => show(props, 0),
            onUpdate: (props) => show(props, 0),
            onKeyDown: ({ event }) => {
              if (state === null || state.items.length === 0) return false;
              const count = state.items.length;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                const step = event.key === "ArrowDown" ? 1 : -1;
                set({ ...state, index: (state.index + step + count) % count });
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                const item = state.items[state.index];
                if (item === undefined) return false;
                state.choose(item);
                return true;
              }
              if (event.key === "Escape") {
                set(null);
                return true;
              }
              return false;
            },
            onExit: () => set(null),
          }),
        }),
      ];
    },
  });
  return {
    extension,
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * The list of the menu. The focus stays in the editor, which points at the
 * highlighted option with `aria-activedescendant`.
 */
export function SlashList({
  menu,
  editor,
  label,
  empty,
}: {
  menu: ReturnType<typeof createSlashMenu>;
  editor: Editor;
  label: string;
  empty: string;
}) {
  const id = useId();
  const state = useSyncExternalStore(menu.subscribe, menu.get);
  const active = state?.items[state.index];
  const activeId = active === undefined ? null : `${id}-${active.id}`;
  useEffect(() => {
    // Read only with the menu open: before that the view may not be mounted.
    if (activeId === null) return;
    const element = editor.view.dom;
    element.setAttribute("aria-controls", id);
    element.setAttribute("aria-activedescendant", activeId);
    return () => {
      element.removeAttribute("aria-controls");
      element.removeAttribute("aria-activedescendant");
    };
  }, [editor, id, activeId]);
  if (state === null) return null;
  return (
    <div
      id={id}
      role="listbox"
      aria-label={label}
      className="fixed z-40 flex max-h-72 w-56 flex-col overflow-y-auto rounded-md border border-border bg-surface p-1 shadow-md"
      style={{ left: state.left, top: state.top }}
    >
      {state.items.length === 0 && <p className="p-2 text-sm text-muted-foreground">{empty}</p>}
      {state.items.map((item, i) => (
        <div
          key={item.id}
          id={`${id}-${item.id}`}
          role="option"
          tabIndex={-1}
          aria-selected={i === state.index}
          className="cursor-pointer rounded-sm px-2 py-1 text-sm aria-selected:bg-muted"
          // Before the editor loses the focus.
          onMouseDown={(event) => {
            event.preventDefault();
            state.choose(item);
          }}
        >
          {item.label}
        </div>
      ))}
    </div>
  );
}
