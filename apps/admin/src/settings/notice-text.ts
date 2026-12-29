/**
 * The two site notices the dashboard shows on their own, with their text in
 * the core catalog. The texts of the others load with System
 * (`notice-messages.ts`), so the initial chunk keeps its budget.
 */
export const THEME_NOTICE_TEXT = {
  theme_fallback: "system.notice.theme_fallback",
  theme_unavailable: "system.notice.theme_unavailable",
} as const;

export type ThemeNotice = keyof typeof THEME_NOTICE_TEXT;

export const isThemeNotice = (code: string): code is ThemeNotice =>
  Object.hasOwn(THEME_NOTICE_TEXT, code);
