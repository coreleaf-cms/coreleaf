import type { ComponentProps } from "react";
import { cn } from "../cn.ts";

/**
 * A table inside a card with a border and a radius, which scrolls sideways
 * when it does not fit (the admin's redesign, R-3). Name it with `aria-label`
 * or `aria-labelledby` when the page has more than one.
 */
export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div
      data-slot="table"
      className="w-full overflow-x-auto rounded-lg border border-border bg-surface shadow-sm"
    >
      <table className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  );
}

export function TableHeader({ className, ...props }: ComponentProps<"thead">) {
  return <thead className={cn("border-b border-border", className)} {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return (
    <tbody
      className={cn("[&>tr:not(:last-child)]:border-b [&>tr]:border-border", className)}
      {...props}
    />
  );
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn("hover:bg-muted/50", className)} {...props} />;
}

/** A column's heading. `numeric` aligns it to the end, like its cells. */
export function TableHead({
  className,
  numeric = false,
  ...props
}: ComponentProps<"th"> & { numeric?: boolean }) {
  return (
    <th
      scope="col"
      className={cn(
        "h-10 px-4 text-xs font-medium whitespace-nowrap text-muted-foreground",
        numeric ? "text-end" : "text-start",
        className,
      )}
      {...props}
    />
  );
}

/** A cell. `numeric` aligns it to the end with tabular figures. */
export function TableCell({
  className,
  numeric = false,
  ...props
}: ComponentProps<"td"> & { numeric?: boolean }) {
  return (
    <td
      className={cn("px-4 py-3 align-middle", numeric && "text-end tabular-nums", className)}
      {...props}
    />
  );
}
