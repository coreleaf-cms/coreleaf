import { Component, type ComponentType, type ReactNode, Suspense, use } from "react";

/** The modules imported so far, by URL: each once. */
const modules = new Map<string, Promise<ComponentType<never>>>();

/** A plugin module's default export, a component; a module without one fails. */
export function loadPluginModule(url: string): Promise<ComponentType<never>> {
  let loading = modules.get(url);
  if (loading === undefined) {
    loading = (import(/* @vite-ignore */ url) as Promise<{ default?: unknown }>).then((module) => {
      if (typeof module.default !== "function") {
        throw new Error(`${url} has no default export that is a component`);
      }
      return module.default as ComponentType<never>;
    });
    modules.set(url, loading);
  }
  return loading;
}

interface BoundaryProps {
  fallback: ReactNode;
  onError?: ((error: unknown) => void) | undefined;
  children: ReactNode;
}

/** What a plugin's module renders, isolated: its failure shows `fallback`, never a broken admin. */
export class PluginBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    console.error(error);
    this.props.onError?.(error);
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Loaded<P extends object>({ url, props }: { url: string; props: P }) {
  const Module = use(loadPluginModule(url)) as unknown as ComponentType<P>;
  return <Module {...props} />;
}

/**
 * A plugin's module at `url`, given `props`: loaded when first shown, inside
 * its own boundary. `fallback` shows while it loads, `failed` if it fails.
 */
export function PluginModule<P extends object>(props: {
  url: string;
  props: P;
  fallback: ReactNode;
  failed: ReactNode;
  onError?: (error: unknown) => void;
}) {
  return (
    <PluginBoundary key={props.url} fallback={props.failed} onError={props.onError}>
      <Suspense fallback={props.fallback}>
        <Loaded url={props.url} props={props.props} />
      </Suspense>
    </PluginBoundary>
  );
}
