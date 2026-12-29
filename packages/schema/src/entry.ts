import { z } from "zod";

/** Entry lifecycle. The trash is a soft delete (`deletedAt`), not a status. */
export const ENTRY_STATUSES = ["draft", "review", "scheduled", "published", "archived"] as const;

export const EntryStatusSchema = z.enum(ENTRY_STATUSES);
export type EntryStatus = z.infer<typeof EntryStatusSchema>;

/** Statuses whose entries must satisfy `required` (ADR 0007). */
export const PUBLIC_STATUSES = ["scheduled", "published"] as const satisfies readonly EntryStatus[];

/** How strictly entry data is validated: drafts ignore `required`, publishing enforces it. */
export const ValidationModeSchema = z.enum(["draft", "publish"]);
export type ValidationMode = z.infer<typeof ValidationModeSchema>;

/** Validation mode for saving an entry with a given status. */
export function validationModeFor(status: EntryStatus): ValidationMode {
  return (PUBLIC_STATUSES as readonly EntryStatus[]).includes(status) ? "publish" : "draft";
}

// ---------------------------------------------------------------------------
// Slugs and locales (ADR 0012)

/** Longest entry slug. */
export const MAX_ENTRY_SLUG_LENGTH = 96;

/**
 * First path segments that belong to the system: the admin, the HTTP API,
 * static assets and media files. No public route may start with them.
 */
export const RESERVED_PATH_PREFIXES = ["admin", "api", "assets", "media"] as const;

/** Slugs that clash with system routes; no entry may use them. */
export const RESERVED_ENTRY_SLUGS = RESERVED_PATH_PREFIXES;

/** Whether a public path starts with a reserved prefix (`/media/x`, `/api`). */
export function isReservedPath(path: string): boolean {
  const [first] = path.split("/").filter((segment) => segment !== "");
  return first !== undefined && (RESERVED_PATH_PREFIXES as readonly string[]).includes(first);
}

/** Letters that Unicode normalization does not reduce to ASCII. */
const TRANSLITERATIONS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  þ: "th",
  ı: "i",
};

/**
 * Normalizes text into a slug: lowercase, transliterated (`á` → `a`, `ñ` → `n`),
 * only `[a-z0-9-]`, no repeated or edge hyphens, at most 96 characters.
 * Returns `""` when nothing is left (a title with only emoji, for example).
 */
export function slugify(text: string): string {
  const ascii = text
    .toLowerCase()
    .replace(/[ßæœøđðłþı]/g, (letter) => TRANSLITERATIONS[letter] ?? letter)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
  return ascii
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_ENTRY_SLUG_LENGTH)
    .replace(/-+$/, "");
}

/** A normalized entry slug. */
export const EntrySlugSchema = z
  .string()
  .max(MAX_ENTRY_SLUG_LENGTH)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug: use lowercase letters, digits and hyphens");

/** Canonical BCP 47 tag (`es-mx` → `es-MX`), or `null` when the tag is invalid. */
export function canonicalLocale(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? null;
  } catch {
    return null;
  }
}

/** A BCP 47 language tag, normalized to its canonical form. */
export const LocaleSchema = z.string().transform((tag, ctx) => {
  const canonical = canonicalLocale(tag);
  if (canonical === null) {
    ctx.issues.push({ code: "custom", message: `Invalid locale: "${tag}"`, input: tag });
    return z.NEVER;
  }
  return canonical;
});
