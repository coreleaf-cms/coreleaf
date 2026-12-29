/** A size in bytes for people: B, kB or MB, in the admin's locale. */
export function formatBytes(
  bytes: number,
  number: (value: number, options?: Intl.NumberFormatOptions) => string,
): string {
  if (bytes < 1000) return number(bytes, { style: "unit", unit: "byte", unitDisplay: "short" });
  if (bytes < 1_000_000) {
    return number(bytes / 1000, { style: "unit", unit: "kilobyte", maximumFractionDigits: 1 });
  }
  return number(bytes / 1_000_000, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
}

/** The library's type filter: a family or an exact type, as `?mime=` takes it. */
export const MEDIA_TYPE_FILTERS = {
  all: undefined,
  images: "image/",
  pdf: "application/pdf",
} as const;
export type MediaTypeFilter = keyof typeof MEDIA_TYPE_FILTERS;
