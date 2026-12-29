import { describe, expect, it } from "vitest";
import { ariaShortcut, isApple, isModK, shortcutLabel } from "./shortcuts.ts";

const press = (init: KeyboardEventInit) =>
  ({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...init }) as KeyboardEvent;

describe("shortcuts", () => {
  it("are shown as each platform does", () => {
    expect(shortcutLabel("Mod-b", true)).toBe("⌘B");
    expect(shortcutLabel("Mod-Shift-8", true)).toBe("⌘⇧8");
    expect(shortcutLabel("Mod-Alt-2", true)).toBe("⌘⌥2");
    expect(shortcutLabel("Mod-b", false)).toBe("Ctrl+B");
    expect(shortcutLabel("Mod-Shift-8", false)).toBe("Ctrl+Shift+8");
  });

  it("are named for assistive technology", () => {
    expect(ariaShortcut("Mod-k", true)).toBe("Meta+K");
    expect(ariaShortcut("Mod-Shift-b", false)).toBe("Control+Shift+B");
  });

  it("know Apple systems", () => {
    expect(isApple("macOS")).toBe(true);
    expect(isApple("MacIntel")).toBe(true);
    expect(isApple("Win32")).toBe(false);
    expect(isApple("Linux x86_64")).toBe(false);
  });

  it("take ⌘K on Apple systems and Ctrl+K elsewhere, nothing else", () => {
    expect(isModK(press({ metaKey: true, key: "k" }), true)).toBe(true);
    expect(isModK(press({ ctrlKey: true, key: "k" }), true)).toBe(false);
    expect(isModK(press({ ctrlKey: true, key: "K" }), false)).toBe(true);
    expect(isModK(press({ metaKey: true, key: "k" }), false)).toBe(false);
    expect(isModK(press({ ctrlKey: true, shiftKey: true, key: "k" }), false)).toBe(false);
  });
});
