/**
 * The initials of a name, for its avatar: the first letters of its first and
 * last words, or a single word's first two letters.
 */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = [...(words[0] ?? "")];
  if (words.length < 2) return first.slice(0, 2).join("").toLocaleUpperCase();
  const last = [...(words.at(-1) ?? "")];
  return `${first[0] ?? ""}${last[0] ?? ""}`.toLocaleUpperCase();
}
