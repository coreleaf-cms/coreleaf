import { useRef } from "react";

/**
 * Radix's dialog gives the focus back to its own trigger when it closes; one
 * opened from elsewhere (a "…" menu, a row) has none. These handlers keep the
 * element that had the focus when it opened, and focus it again on closing.
 * Internal: not exported by the package.
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    },
    onCloseAutoFocus: (event: Event) => {
      const target = opener.current;
      opener.current = null;
      if (target?.isConnected === true) {
        event.preventDefault();
        target.focus();
      }
    },
  };
}
