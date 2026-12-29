// The admin's theme: the system's, light or dark (the redesign's R-1, ADR 0019).
// The choice is kept in localStorage and set on <html> as `data-theme`;
// src/theme-boot.js applies it before the first paint.

/** The key of the choice in localStorage; src/theme-boot.js reads the same one. */
export const THEME_KEY = "cms-admin-theme";

export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

/** The choice kept, `"system"` without one or when storage is off. */
export function themeChoice(): ThemeChoice {
  try {
    const kept = localStorage.getItem(THEME_KEY);
    return kept === "light" || kept === "dark" ? kept : "system";
  } catch {
    return "system";
  }
}

/** Keeps a choice and applies it now. */
export function setThemeChoice(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = choice;
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage is off: the choice holds until the page is left.
  }
}
