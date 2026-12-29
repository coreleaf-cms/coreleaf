import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useState } from "react";
import { useTranslate } from "../locale.tsx";
import { uiMessages } from "../messages.ts";
import { Button } from "./button.tsx";
import { DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./dialog.tsx";
import { useReturnFocus } from "./return-focus.ts";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** A question that names the action and its target: "Delete “About”?". */
  title: ReactNode;
  /** What happens, and what cannot be undone. */
  description?: ReactNode;
  /** More of it, such as what a dry run found. */
  children?: ReactNode;
  /** The confirming button's text: a verb, "Delete". */
  confirmLabel: ReactNode;
  /** `danger` (default) for an action that removes or loses something; `primary` for any other. */
  tone?: "danger" | "primary";
  /** Called on confirming. While the promise it returns is pending, both buttons are disabled. */
  onConfirm(): unknown;
  /** The action is running: both buttons are disabled. */
  pending?: boolean;
}

/**
 * A confirmation before an action (R-3): Cancel on the left and the action on
 * the right; Cancel has the focus when it opens, and the focus goes back to
 * what opened it when it closes.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  tone = "danger",
  onConfirm,
  pending: running = false,
}: ConfirmDialogProps) {
  const t = useTranslate(uiMessages);
  const [waiting, setWaiting] = useState(false);
  const pending = running || waiting;
  const focus = useReturnFocus();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent
        role="alertdialog"
        {...focus}
        {...(description === undefined ? { "aria-describedby": undefined } : {})}
      >
        <DialogTitle className="pr-6">{title}</DialogTitle>
        {description !== undefined && <DialogDescription>{description}</DialogDescription>}
        {children}
        <DialogFooter className="justify-between sm:justify-end">
          <DialogPrimitive.Close asChild>
            <Button variant="secondary" disabled={pending}>
              {t("cancel")}
            </Button>
          </DialogPrimitive.Close>
          <Button
            variant={tone}
            disabled={pending}
            onClick={() => {
              const result = onConfirm();
              if (result instanceof Promise) {
                setWaiting(true);
                void result.finally(() => setWaiting(false));
              }
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogPrimitive.Root>
  );
}
