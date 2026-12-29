import { EllipsisIcon } from "lucide-react";
import { DropdownMenu as MenuPrimitive } from "radix-ui";
import { Fragment, useRef } from "react";
import { cn } from "../cn.ts";
import { Button } from "./button.tsx";
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "./dropdown-menu.tsx";

/** One action of a row's "…" menu. */
export interface RowAction {
  label: string;
  /**
   * Runs once the menu has closed and given the focus back to its button, so a
   * dialog it opens returns the focus there too.
   */
  onSelect(): void;
  /** An action that removes or loses something: red, after a separator. Its `onSelect` must ask first (`ConfirmDialog`). */
  danger?: boolean;
  disabled?: boolean;
}

export interface RowActionsProps {
  /** The button's accessible name, which names the row: "Actions for “About”". */
  label: string;
  /** In order: Edit, View, Duplicate, then the dangerous ones, which go last after a separator. */
  actions: readonly RowAction[];
}

/** The "…" menu at the end of a table's row (R-3). */
export function RowActions({ label, actions }: RowActionsProps) {
  const chosen = useRef<RowAction | null>(null);
  const safe = actions.filter((action) => action.danger !== true);
  const danger = actions.filter((action) => action.danger === true);
  const item = (action: RowAction) => (
    <DropdownMenuItem
      key={action.label}
      disabled={action.disabled === true}
      className={cn(
        action.danger === true && "text-danger-text data-[highlighted]:bg-danger-subtle",
      )}
      onSelect={() => {
        chosen.current = action;
      }}
    >
      {action.label}
    </DropdownMenuItem>
  );
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={label}>
          <EllipsisIcon aria-hidden="true" className="size-4" />
        </Button>
      </MenuPrimitive.Trigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={() => {
          const action = chosen.current;
          chosen.current = null;
          // After Radix has focused the trigger again.
          if (action !== null) setTimeout(() => action.onSelect(), 0);
        }}
      >
        {safe.map(item)}
        {safe.length > 0 && danger.length > 0 && <DropdownMenuSeparator />}
        {danger.map((action) => (
          <Fragment key={action.label}>{item(action)}</Fragment>
        ))}
      </DropdownMenuContent>
    </MenuPrimitive.Root>
  );
}
