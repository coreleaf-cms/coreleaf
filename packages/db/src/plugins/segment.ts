import { createHash } from "node:crypto";
import { PLUGIN_SEGMENT_MAX_LENGTH } from "@coreleaf/schema/manifests";

/** Characters of the short hash a segment gets when it is long or already taken. */
const HASH_LENGTH = 6;

const shortHash = (name: string, salt: number) =>
  createHash("sha256")
    .update(salt === 0 ? name : `${name}\0${salt}`)
    .digest("hex")
    .slice(0, HASH_LENGTH);

/** The package name in snake_case: `@acme/forms` → `acme_forms`. */
function snakeCase(name: string): string {
  const words = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  return /^[a-z]/.test(words) ? words : `p_${words}`;
}

/**
 * The base without `_`, cut, with a short hash: `acmeforms3f2a1c`. Without
 * `_` it cannot be read as another segment followed by a table name.
 */
function withHash(base: string, name: string, salt: number): string {
  return `${base.replaceAll("_", "").slice(0, PLUGIN_SEGMENT_MAX_LENGTH - HASH_LENGTH)}${shortHash(name, salt)}`;
}

/**
 * Two segments clash when they are equal or when one followed by `_` starts
 * the other: `cms_p_acme_forms_x` would be both table `forms_x` of `acme`
 * and table `x` of `acme_forms`.
 */
export function segmentsClash(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

/**
 * The segment of a plugin's tables (ADR 0035): its package name in
 * snake_case, at most 24 characters; when it is longer or clashes with a
 * segment already taken, the name without `_`, cut, with a short hash. Computed once, at
 * install; the stored value is what counts afterwards.
 */
export function pluginSegment(name: string, taken: readonly string[]): string {
  const base = snakeCase(name);
  const free = (segment: string) => !taken.some((other) => segmentsClash(segment, other));
  if (base.length <= PLUGIN_SEGMENT_MAX_LENGTH && free(base)) return base;
  for (let salt = 0; salt < 16; salt += 1) {
    const hashed = withHash(base, name, salt);
    if (free(hashed)) return hashed;
  }
  throw new Error(`No free table segment for the plugin "${name}"`);
}
