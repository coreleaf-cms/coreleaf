import type { ReactNode } from "react";
import { type Crumb, useBreadcrumbs } from "./shell/breadcrumbs.tsx";

/**
 * A screen's header (the redesign's R-2): its title, a short description under
 * it, and its actions on the right, one primary at most. On a second-level
 * screen, `parents` are the screens above it, which the top bar shows as
 * breadcrumbs ending in the title.
 */
export function PageHeader(props: {
  title: string;
  description?: ReactNode;
  parents?: readonly Crumb[];
  actions?: ReactNode;
}) {
  const { title, description, parents = [], actions } = props;
  useBreadcrumbs(parents.length === 0 ? [] : [...parents, { label: title }]);
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {description !== undefined && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions !== undefined && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}
