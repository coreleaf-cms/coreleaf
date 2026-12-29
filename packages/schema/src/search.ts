/**
 * Bumped whenever `foldForSearch` changes, so stored search labels folded the
 * old way are computed again.
 */
export const SEARCH_FOLD_VERSION = 1;

/**
 * Text as entry search compares it, the same on every database: decomposed
 * (NFD) with its combining marks removed, in lower case, trimmed, with runs
 * of white space as one space. "José" and "jose" fold alike, and "Ñandú"
 * becomes "nandu". Letters that do not decompose (ø, æ, ł, ß) stay as they
 * are. `%`, `_` and `\` are kept: escaping them for `LIKE` is the query's job.
 */
export function foldForSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/gu, " ");
}
