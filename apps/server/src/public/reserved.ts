import { RESERVED_PATH_PREFIXES } from "@coreleaf/schema";

/** Under `/admin`, `/api`, `/assets` or `/media`: their own 404, never the theme's (ADR 0027). */
export function isReservedPath(path: string): boolean {
  const first = path.split("/", 2)[1] ?? "";
  return (RESERVED_PATH_PREFIXES as readonly string[]).includes(first);
}
