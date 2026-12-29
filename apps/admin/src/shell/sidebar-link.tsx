import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { type FocusEvent, type MouseEvent, useState } from "react";

/**
 * A link of the sidebar (the redesign's R-2): its icon and label; the active
 * one on the surface with its icon filled. Collapsed to the rail, the label is
 * read by assistive technology and shown as a tooltip on hover and on the
 * keyboard's focus; the tooltip is fixed next to its link, so the rail's scroll
 * does not clip it. The plugins' pages use it too.
 */
export function SidebarLink(props: {
  to: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean | undefined;
  collapsed: boolean;
}) {
  const { to, label, icon: Icon, exact = false, collapsed } = props;
  const [tip, setTip] = useState({ top: 0, left: 0 });
  const place = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setTip({ top: box.top + box.height / 2, left: box.right + 12 });
  };
  return (
    <Link
      {...(collapsed ? { onMouseEnter: place, onFocus: place } : {})}
      to={to}
      activeOptions={{ exact }}
      activeProps={{ "aria-current": "page" }}
      className="group/link relative flex h-9 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-surface aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {({ isActive }) => (
        <>
          <Icon
            aria-hidden
            className="size-4 shrink-0"
            {...(isActive ? { fill: "currentColor", fillOpacity: 0.2 } : {})}
          />
          <span className={collapsed ? "sr-only" : "truncate"}>{label}</span>
          {collapsed && (
            <span
              aria-hidden
              style={tip}
              className="pointer-events-none fixed z-50 hidden -translate-y-1/2 whitespace-nowrap rounded-md border border-border bg-surface-raised px-2 py-1 text-xs text-foreground shadow-md group-hover/link:block group-focus-visible/link:block"
            >
              {label}
            </span>
          )}
        </>
      )}
    </Link>
  );
}
