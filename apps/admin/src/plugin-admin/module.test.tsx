import { describe, expect, it, vi } from "vitest";
import { loadPluginModule, PluginBoundary } from "./module.tsx";

const moduleUrl = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;

describe("a plugin's admin module (ADR 0037)", () => {
  it("is loaded once, and must export a component", async () => {
    const url = moduleUrl("export default function Panel() { return null; }");
    const first = loadPluginModule(url);
    expect(loadPluginModule(url)).toBe(first);
    expect(typeof (await first)).toBe("function");
    await expect(loadPluginModule(moduleUrl("export const x = 1;"))).rejects.toThrow(
      "has no default export that is a component",
    );
    await expect(loadPluginModule(moduleUrl("throw new Error('broken');"))).rejects.toThrow(
      "broken",
    );
  });

  it("shows its fallback, never a broken admin, when it fails: a block editor's is the generated form", () => {
    const generic = "the generated form";
    const onError = vi.fn();
    const boundary = new PluginBoundary({ fallback: generic, onError, children: "the editor" });
    expect(boundary.render()).toBe("the editor");

    // React calls these when the module fails to load or throws while rendering.
    boundary.state = PluginBoundary.getDerivedStateFromError();
    const error = new Error("the editor threw");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    boundary.componentDidCatch(error);
    log.mockRestore();
    expect(boundary.render()).toBe(generic);
    expect(onError).toHaveBeenCalledWith(error);
  });
});
