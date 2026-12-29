import type { ComponentType, ReactNode } from "react";
import { cn } from "../cn.ts";

/** A badge's color: `neutral` for roles and kinds; the others for states. */
export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

export interface BadgeProps {
  /** Default: `neutral`. A state always pairs its color with an icon and a text, never a color alone. */
  tone?: BadgeTone;
  /** An icon component, such as one of lucide-react's; it is hidden from assistive technology. */
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  /** The badge's text. */
  children: ReactNode;
  className?: string;
}

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-muted text-foreground",
  success: "bg-success-subtle text-success-text",
  warning: "bg-warning-subtle text-warning-text",
  danger: "bg-danger-subtle text-danger-text",
  info: "bg-info-subtle text-info-text",
};

/** A short label for a state, a role or a kind (the admin's redesign, R-3). */
export function Badge({ tone = "neutral", icon: Icon, children, className }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {Icon !== undefined && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      {children}
    </span>
  );
}
