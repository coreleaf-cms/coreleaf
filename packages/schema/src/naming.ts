/**
 * Naming rules shared by the contracts and `@coreleaf/db` (ADR 0007). Field names
 * are camelCase in code and snake_case in the database; every generated
 * identifier must fit in Postgres's 63-byte limit.
 */

/** Longest collection, singleton or taxonomy slug. */
export const MAX_SLUG_LENGTH = 24;

/** Longest field or subfield name, measured after converting it to snake_case. */
export const MAX_COLUMN_NAME_LENGTH = 30;

/** `variantPrice` → `variant_price`. Field names have no `_`, so the mapping is one to one. */
export function toSnakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/**
 * `variant_price` → `variantPrice`: the inverse of `toSnakeCase` for every
 * field name, which is how a theme's data names fields (ADR 0058).
 */
export function fromSnakeCase(name: string): string {
  return name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}
