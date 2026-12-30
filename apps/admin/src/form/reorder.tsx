import { useTranslate } from "@coreleaf/admin-ui";
import { GripVertical } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { coreMessages } from "../messages.ts";

/** Where a moved item lands, named by its neighbour in the order before the move. */
export type Placement = { before: string } | { after: string };

/**
 * The placement that puts the item at `from` at index `to` of the order
 * without it: before the item now at `to` when it moves up, after it when it
 * moves down.
 */
export function placementOf(ids: readonly string[], from: number, to: number): Placement | null {
  if (from === to) return null;
  const target = ids[to];
  if (target === undefined) return null;
  return to < from ? { before: target } : { after: target };
}

/** The order with the item at `from` moved to `to`. */
export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/**
 * The index a dragged item would land at: how many of the other items have
 * their middle above the pointer. The middles are those of the order when the
 * drag started, so the preview moving under the pointer does not make it jump.
 */
export function dropIndex(middles: readonly number[], from: number, y: number): number {
  let index = 0;
  for (const [i, middle] of middles.entries()) {
    if (i !== from && middle < y) index++;
  }
  return index;
}

interface Drag {
  from: number;
  to: number;
  by: "pointer" | "keyboard";
  middles: number[];
}

/**
 * Reordering a list by hand: with the pointer on each item's handle, and with
 * the keyboard on that handle (Space picks the item up, the arrows move it,
 * Space drops it and Escape puts it back), announced to screen readers. The
 * list shows the order the move would give while it lasts; `onMove` gets the
 * item and where it goes, named by a neighbour.
 */
export function useReorder<T>({
  items,
  idOf,
  labelOf,
  onMove,
  disabled = false,
}: {
  items: readonly T[];
  idOf: (item: T) => string;
  labelOf: (item: T) => string;
  onMove: (item: T, placement: Placement) => void;
  disabled?: boolean;
}) {
  const t = useTranslate(coreMessages);
  const instructions = useId();
  const rows = useRef(new Map<string, HTMLElement>());
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [announcement, setAnnouncement] = useState("");
  /** The order a drop asked for, shown until the list itself changes. */
  const [dropped, setDropped] = useState<{ ids: string[]; items: readonly T[] } | null>(null);
  const focus = useRef<string | null>(null);

  const ids = items.map(idOf);
  const shown =
    drag !== null
      ? moved(items, drag.from, drag.to)
      : dropped !== null && dropped.items === items
        ? dropped.ids
            .map((id) => items.find((item) => idOf(item) === id))
            .filter((item): item is T => item !== undefined)
        : items;

  useEffect(() => {
    if (dropped !== null && dropped.items !== items) setDropped(null);
  }, [items, dropped]);

  // A handle moved by the keyboard keeps the focus while its list reorders,
  // until the saved order arrives.
  useLayoutEffect(() => {
    if (focus.current === null) return;
    const handle = handles.current.get(focus.current);
    if (handle !== undefined && document.activeElement !== handle) handle.focus();
    if (drag === null && dropped === null) focus.current = null;
  });

  const count = items.length;
  const say = (
    key: "order.lifted" | "order.over" | "order.dropped" | "order.cancelled",
    item: T,
    to: number,
  ) => setAnnouncement(t(key, { label: labelOf(item), position: to + 1, count }));

  function finish(current: Drag) {
    setDrag(null);
    const item = items[current.from];
    if (item === undefined) return;
    const placement = placementOf(ids, current.from, current.to);
    if (current.by === "keyboard") focus.current = idOf(item);
    if (placement === null) {
      say("order.cancelled", item, current.from);
      return;
    }
    say("order.dropped", item, current.to);
    setDropped({ ids: moved(ids, current.from, current.to), items });
    onMove(item, placement);
  }

  function middles(): number[] {
    return ids.map((id) => {
      const box = rows.current.get(id)?.getBoundingClientRect();
      return box === undefined ? 0 : box.top + box.height / 2;
    });
  }

  function handleProps(item: T) {
    const id = idOf(item);
    const index = ids.indexOf(id);
    const lifted = drag !== null && ids[drag.from] === id;
    return {
      ref: (element: HTMLButtonElement | null) => {
        if (element === null) handles.current.delete(id);
        else handles.current.set(id, element);
      },
      type: "button" as const,
      // Not `disabled`: a disabled button drops the focus while a move is saved.
      "aria-disabled": disabled || undefined,
      "aria-label": t("order.handle", { label: labelOf(item) }),
      "aria-describedby": instructions,
      "aria-pressed": lifted,
      className:
        "inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-pressed:cursor-grabbing aria-pressed:bg-muted",
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (disabled || event.button !== 0 || drag?.by === "keyboard") return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ from: index, to: index, by: "pointer", middles: middles() });
      },
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        if (drag?.by !== "pointer") return;
        const to = dropIndex(drag.middles, drag.from, event.clientY);
        if (to !== drag.to) setDrag({ ...drag, to });
      },
      onPointerUp: () => {
        if (drag?.by === "pointer") finish(drag);
      },
      onPointerCancel: () => {
        if (drag?.by === "pointer") setDrag(null);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (disabled) return;
        if (drag === null) {
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          focus.current = id;
          setDrag({ from: index, to: index, by: "keyboard", middles: [] });
          say("order.lifted", item, index);
          return;
        }
        if (drag.by !== "keyboard" || !lifted) return;
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const to = Math.max(0, Math.min(count - 1, drag.to + (event.key === "ArrowUp" ? -1 : 1)));
          setDrag({ ...drag, to });
          say("order.over", item, to);
        } else if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          finish(drag);
        } else if (event.key === "Escape" || event.key === "Tab") {
          if (event.key === "Escape") event.preventDefault();
          setDrag(null);
          say("order.cancelled", item, drag.from);
        }
      },
    };
  }

  function rowProps(item: T) {
    const id = idOf(item);
    return {
      ref: (element: HTMLElement | null) => {
        if (element === null) rows.current.delete(id);
        else rows.current.set(id, element);
      },
      "data-dragging": drag !== null && ids[drag.from] === id ? "" : undefined,
    };
  }

  /** The instructions the handles point to, and the announcements; render once, inside the list's section. */
  const live = (
    <>
      <p id={instructions} className="sr-only">
        {t("order.instructions")}
      </p>
      <p aria-live="assertive" className="sr-only">
        {announcement}
      </p>
    </>
  );

  return { shown, handleProps, rowProps, live, dragging: drag !== null };
}

/** The handle's icon: six dots. */
export function HandleIcon() {
  return <GripVertical aria-hidden="true" className="size-4" />;
}
