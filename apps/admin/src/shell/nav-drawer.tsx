import { Dialog, DialogContent, DialogTitle, useTranslate } from "@coreleaf/admin-ui";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { coreMessages } from "../messages.ts";
import type { Me } from "../session.ts";
import { Sidebar } from "./sidebar.tsx";

/**
 * The sidebar as a drawer, below 1024 px (the redesign's R-2): it traps the
 * focus, closes with Esc or when a link is followed, and gives the focus back
 * to the button that opened it. Its own chunk: loaded on the first opening.
 */
export default function NavDrawer(props: {
  me: Me;
  open: boolean;
  onClose(): void;
  /** The button that opened it, which gets the focus back: Radix gives it to a trigger of its own. */
  opener: HTMLElement | null;
}) {
  const t = useTranslate(coreMessages);
  const path = useRouterState({ select: (state) => state.location.pathname });
  const last = useRef(path);
  const { onClose } = props;
  // A link followed: the drawer closes once per new path.
  useEffect(() => {
    if (path === last.current) return;
    last.current = path;
    onClose();
  }, [path, onClose]);
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          props.opener?.focus();
        }}
        className="top-0 left-0 h-full max-w-72 translate-x-0 translate-y-0 gap-0 rounded-none border-0 border-r p-0"
      >
        <DialogTitle className="sr-only">{t("nav.label")}</DialogTitle>
        <Sidebar me={props.me} rail={false} collapsed={false} />
      </DialogContent>
    </Dialog>
  );
}
