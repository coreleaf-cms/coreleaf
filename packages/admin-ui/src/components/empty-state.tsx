import type { ComponentType, ReactNode } from "react";

export interface EmptyStateProps {
  /** An icon component, such as one of lucide-react's; it is hidden from assistive technology. */
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  /** One sentence: what is missing. */
  title: ReactNode;
  /** Optional: a line more about it. */
  description?: ReactNode;
  /** Optional: the page's primary action, such as a button to create the first item. */
  action?: ReactNode;
}

/** What a list shows when it has nothing: an icon, a sentence and the primary action (R-3). */
export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-12 text-center"
    >
      {Icon !== undefined && <Icon aria-hidden="true" className="size-8 text-muted-foreground" />}
      <p className="font-medium">{title}</p>
      {description !== undefined && (
        <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
      )}
      {action}
    </div>
  );
}
