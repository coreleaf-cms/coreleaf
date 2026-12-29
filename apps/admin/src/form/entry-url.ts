/** What a route pattern is filled with (ADR 0016). */
export interface PlannedRoute {
  id: string;
  slug: string;
  /** The publication date; read in UTC, as the server does. */
  date: Date;
  /** The parent's path (`/about`), for patterns with `:path`; `null` at the top level. */
  parentPath: string | null;
}

/**
 * The path an entry would get from a pattern, before the server says so: the
 * preview of a new entry, or of a slug not saved yet. The server's `route`
 * stays the reference once there is one (it also suffixes taken paths).
 */
export function plannedPath(pattern: string, entry: PlannedRoute): string {
  const parent = entry.parentPath?.replace(/^\/+|\/+$/g, "") ?? "";
  const values: Record<string, string> = {
    id: entry.id,
    slug: entry.slug,
    path: parent === "" ? entry.slug : `${parent}/${entry.slug}`,
    year: String(entry.date.getUTCFullYear()),
    month: String(entry.date.getUTCMonth() + 1).padStart(2, "0"),
    day: String(entry.date.getUTCDate()).padStart(2, "0"),
  };
  return pattern
    .split("/")
    .map((segment) => (segment.startsWith(":") ? (values[segment.slice(1)] ?? segment) : segment))
    .join("/");
}

/** A served path with a new slug in place of the old one, when the path ends with it. */
export function withSlug(path: string, oldSlug: string, newSlug: string): string {
  const segments = path.split("/");
  if (segments.at(-1) !== oldSlug) return path;
  return [...segments.slice(0, -1), newSlug].join("/");
}
