import { RoutePatternSchema, routeParamsOf } from "@coreleaf/schema";
import { ApiError, LocaleChangeDetailsSchema, type Setting } from "@coreleaf/sdk";

/** The values of the plain settings, by key; secrets are entered apart. */
export type SettingValues = Record<string, unknown>;

export function plainValues(settings: readonly Setting[]): SettingValues {
  return Object.fromEntries(
    settings.filter((setting) => setting.secret === null).map((s) => [s.key, s.value]),
  );
}

/** Only what the form changed, so locked and untouched settings are never sent. */
export function changedValues(original: SettingValues, draft: SettingValues): SettingValues {
  return Object.fromEntries(
    Object.entries(draft).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key]),
    ),
  );
}

/** Secrets that can no longer be read (ADR 0025): they must be entered again. */
export function inaccessibleSecrets(settings: readonly Setting[]): Setting[] {
  return settings.filter((setting) => setting.secret !== null && setting.secret.error !== null);
}

/**
 * The permalinks offered in plain language (ADR 0016); any other pattern is
 * "custom". The order is the menu's.
 */
export const PERMALINK_PRESETS = [
  { id: "name", pattern: "/:slug" },
  { id: "date", pattern: "/:year/:month/:day/:slug" },
  { id: "month", pattern: "/:year/:month/:slug" },
  { id: "blog", pattern: "/blog/:slug" },
] as const;

export type PermalinkChoice = (typeof PERMALINK_PRESETS)[number]["id"] | "custom";

/** The preset a saved pattern is, or `custom`. */
export function permalinkChoice(pattern: string): PermalinkChoice {
  return PERMALINK_PRESETS.find((preset) => preset.pattern === pattern)?.id ?? "custom";
}

/** The keys a custom permalink can use, in the order of their buttons. */
export const PERMALINK_KEYS = ["slug", "year", "month", "day", "id"] as const;

/** A post to show permalinks with: the latest published one, or a made-up one. */
export interface PermalinkSample {
  id: string;
  slug: string;
  /** Its publication date; year, month and day are read in UTC, as the server does. */
  date: Date;
}

/** The path a pattern gives the sample post. Unknown keys stay as they are. */
export function examplePath(pattern: string, sample: PermalinkSample): string {
  const values: Record<string, string> = {
    id: sample.id,
    slug: sample.slug,
    year: String(sample.date.getUTCFullYear()),
    month: String(sample.date.getUTCMonth() + 1).padStart(2, "0"),
    day: String(sample.date.getUTCDate()).padStart(2, "0"),
  };
  return pattern
    .split("/")
    .map((segment) => (segment.startsWith(":") ? (values[segment.slice(1)] ?? segment) : segment))
    .join("/");
}

/**
 * The rules of the server for a URL pattern that follows a setting (ADR
 * 0047), with its messages; empty when valid. `:path` needs a hierarchical
 * collection.
 */
export function permalinkProblems(pattern: string, hierarchical = false): string[] {
  const result = RoutePatternSchema.safeParse(pattern);
  const problems = result.success ? [] : result.error.issues.map((issue) => issue.message);
  if (result.success && !hierarchical && routeParamsOf(pattern).includes("path")) {
    problems.push(":path needs a hierarchical collection (supports.hierarchical)");
  }
  return [...new Set(problems)];
}

/** Text with `insert` in place of the selection, and where the caret goes after it. */
export function insertText(
  text: string,
  start: number,
  end: number,
  insert: string,
): { text: string; caret: number } {
  // A key is a whole segment: it gets its slash when the text before has none.
  const before = text.slice(0, start);
  const piece = before.endsWith("/") || before === "" ? insert : `/${insert}`;
  const lead = before === "" && !piece.startsWith("/") ? `/${piece}` : piece;
  return { text: before + lead + text.slice(end), caret: start + lead.length };
}

const MEGABYTE = 1024 * 1024;

export const bytesToMegabytes = (bytes: number) => Math.round((bytes / MEGABYTE) * 100) / 100;
export const megabytesToBytes = (megabytes: number) => Math.round(megabytes * MEGABYTE);

/** What a change of settings does to published content, before it is confirmed. */
export interface ContentChanges {
  /** Published entries whose address changes, when a permalink changes. */
  posts: number | null;
  /** Content that moves to another locale, when the site's language changes (ADR 0012). */
  locale: { from: string; to: string; entries: number; singletons: number } | null;
}

/** The changes a `migration_needs_confirmation` error describes, or `null` for any other error. */
export function contentChanges(error: unknown): ContentChanges | null {
  if (!(error instanceof ApiError) || error.code !== "migration_needs_confirmation") return null;
  const details = error.details as { routes?: { changed?: unknown } } | undefined;
  const changed = details?.routes?.changed;
  const locale = LocaleChangeDetailsSchema.safeParse(error.details);
  return {
    posts: typeof changed === "number" ? changed : null,
    locale: locale.success ? locale.data.locale : null,
  };
}
