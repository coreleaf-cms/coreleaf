const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A stored date and time (ISO 8601, any offset) as `datetime-local` shows it:
 * in the browser's time zone, to the minute.
 */
export function isoToLocalInput(iso: unknown): string {
  if (typeof iso !== "string" || iso === "") return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** What `datetime-local` holds, in the browser's time zone, as ISO 8601 in UTC; `null` when empty. */
export function localInputToIso(local: string): string | null {
  if (local === "") return null;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The browser's time zone, shown next to a date and time. */
export const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
