/** The decimal separator of a language: `.` in English, `,` in Spanish. */
export function decimalSeparator(locale: string): string {
  return (
    new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === "decimal")
      ?.value ?? "."
  );
}

const CANONICAL = /^-?\d+(?:\.\d+)?$/;

/**
 * The value of a number typed in a text input (never `type="number"`, which
 * rounds, drops trailing zeros and changes with the mouse wheel).
 *
 * - `.` is always the decimal separator; `,` too where the language uses it.
 * - No thousands separators: `1.000,50` is not read.
 * - Empty: `null`. An exact decimal stays text (`"199.90"`); another number is a number.
 * - Anything else is kept as typed, so the check shows it under the field
 *   instead of losing it.
 */
export function parseNumberText(text: string, locale: string, exact: boolean): unknown {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const separator = decimalSeparator(locale);
  const separators = trimmed.match(/[.,]/g) ?? [];
  const normalized =
    separator === "," && separators.length === 1 ? trimmed.replace(",", ".") : trimmed;
  if (!CANONICAL.test(normalized)) return text;
  return exact ? normalized : Number(normalized);
}

/** A stored number as the input shows it, with the language's decimal separator. */
export function formatNumberValue(value: unknown, locale: string): string {
  if (typeof value !== "number" && typeof value !== "string") return "";
  const text = String(value);
  return CANONICAL.test(text) ? text.replace(".", decimalSeparator(locale)) : text;
}
