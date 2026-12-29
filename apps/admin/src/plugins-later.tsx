import { lazy, Suspense, useEffect, useState } from "react";

// The plugins' admin code (ADR 0037): one chunk, imported after the first render.
const Boot = lazy(() => import("./plugin-admin/boot.tsx"));

/**
 * What the running plugins add to the shell: the links to their pages, or
 * their dashboard panels. Rendered once the screen has rendered, so none of it
 * is part of the boot; new admin code loads lazily by default (ADR 0037).
 */
export function PluginsLater(props: { dashboard?: boolean; collapsed?: boolean }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    ready && (
      <Suspense>
        <Boot dashboard={props.dashboard} collapsed={props.collapsed ?? false} />
      </Suspense>
    )
  );
}
