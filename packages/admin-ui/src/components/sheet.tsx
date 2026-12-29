import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { useTranslate } from "../locale.tsx";
import { uiMessages } from "../messages.ts";
import { useReturnFocus } from "./return-focus.ts";

export interface SheetProps {
  open: boolean;
  /**
   * Called to open or close it: Esc, the close button, a click outside. To keep
   * unsaved changes, ask first and leave `open` as it is.
   */
  onOpenChange(open: boolean): void;
  /** Its heading, which names it. */
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Its actions, kept at the bottom: Cancel, then the primary action. */
  footer?: ReactNode;
}

/**
 * A side panel to edit one item over its list (R-3): modal, it traps the focus
 * and gives it back to what opened it when it closes.
 */
export function Sheet({ open, onOpenChange, title, description, children, footer }: SheetProps) {
  const t = useTranslate(uiMessages);
  const focus = useReturnFocus();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay" />
        <DialogPrimitive.Content
          data-slot="sheet"
          {...focus}
          {...(description === undefined ? { "aria-describedby": undefined } : {})}
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-border bg-surface-raised shadow-md"
        >
          <header className="flex items-start justify-between gap-4 border-b border-border p-6">
            <div className="flex flex-col gap-1">
              <DialogPrimitive.Title className="text-lg font-semibold">
                {title}
              </DialogPrimitive.Title>
              {description !== undefined && (
                <DialogPrimitive.Description className="text-sm text-muted-foreground">
                  {description}
                </DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <XIcon aria-hidden="true" className="size-4" />
              <span className="sr-only">{t("close")}</span>
            </DialogPrimitive.Close>
          </header>
          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">{children}</div>
          {footer !== undefined && (
            <footer className="flex justify-end gap-2 border-t border-border p-4">{footer}</footer>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
