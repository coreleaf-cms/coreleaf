/**
 * Keyboard shortcuts written once, as ProseMirror names them (`Mod-Shift-8`),
 * and shown as the platform does: `⌘⇧8` on Apple systems, `Ctrl+Shift+8`
 * elsewhere.
 */

export const isApple = (platform: string): boolean => /Mac|iPhone|iPad|iPod/i.test(platform);

/**
 * The browser's platform, or `""` outside one: `navigator.platform`, the one
 * ProseMirror reads to decide what `Mod` is, so the labels and ⌘K agree with
 * its own shortcuts.
 */
export function currentPlatform(): string {
  return typeof navigator === "undefined" ? "" : navigator.platform;
}

const parts = (keys: string) => keys.split("-");
const key = (part: string) => (part.length === 1 ? part.toUpperCase() : part);

/** For people: `⌘⇧8` or `Ctrl+Shift+8`. */
export function shortcutLabel(keys: string, apple: boolean): string {
  const symbols: Record<string, string> = apple
    ? { Mod: "⌘", Shift: "⇧", Alt: "⌥" }
    : { Mod: "Ctrl", Shift: "Shift", Alt: "Alt" };
  const out = parts(keys).map((part) => symbols[part] ?? key(part));
  return apple ? out.join("") : out.join("+");
}

/** For `aria-keyshortcuts`: `Meta+Shift+8` or `Control+Shift+8`. */
export function ariaShortcut(keys: string, apple: boolean): string {
  return parts(keys)
    .map((part) => (part === "Mod" ? (apple ? "Meta" : "Control") : key(part)))
    .join("+");
}

/** Whether a key event is `Mod-K`: ⌘K on Apple systems, Ctrl+K elsewhere. */
export function isModK(event: KeyboardEvent, apple: boolean): boolean {
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k";
}
