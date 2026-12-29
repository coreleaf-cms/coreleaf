import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useTranslate } from "../locale.tsx";
import { uiMessages } from "../messages.ts";
import { Button } from "./button.tsx";

export interface MoveButtonsProps {
  /** Position of the item in its list, from 0. */
  readonly index: number;
  readonly count: number;
  readonly onMove: (from: number, to: number) => void;
  /** Names the item for screen readers ("Move up: Hotel 2"). */
  readonly itemLabel?: string;
}

type Direction = "up" | "down";

/**
 * Move up and move down buttons: reordering that works with the keyboard and screen readers (ADR 0019).
 *
 * The focus stays on the item that moved: on the button used, or on the other one when the
 * item reaches an end of the list and the button used is disabled. The list must key its
 * items by a stable id, never the index, so these buttons move with their item.
 */
export function MoveButtons({ index, count, onMove, itemLabel }: MoveButtonsProps) {
  const t = useTranslate(uiMessages);
  const label = (text: string) => (itemLabel === undefined ? text : `${text}: ${itemLabel}`);
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  const moved = useRef<Direction | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the item's position changes.
  useLayoutEffect(() => {
    const direction = moved.current;
    if (direction === null) return;
    moved.current = null;
    const used = direction === "up" ? up.current : down.current;
    const other = direction === "up" ? down.current : up.current;
    (used !== null && !used.disabled ? used : other)?.focus();
  }, [index, count]);

  const move = (direction: Direction) => {
    moved.current = direction;
    onMove(index, direction === "up" ? index - 1 : index + 1);
  };

  return (
    <span className="inline-flex gap-1">
      <Button
        ref={up}
        variant="ghost"
        size="icon"
        aria-label={label(t("moveUp"))}
        disabled={index === 0}
        onClick={() => move("up")}
      >
        <ArrowUpIcon aria-hidden="true" className="size-4" />
      </Button>
      <Button
        ref={down}
        variant="ghost"
        size="icon"
        aria-label={label(t("moveDown"))}
        disabled={index === count - 1}
        onClick={() => move("down")}
      >
        <ArrowDownIcon aria-hidden="true" className="size-4" />
      </Button>
    </span>
  );
}
