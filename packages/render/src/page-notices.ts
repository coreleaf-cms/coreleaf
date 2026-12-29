import type { PageNoticeCode } from "@coreleaf/schema";

/**
 * What the public render works around on a page, counted per code and
 * subject instead of logged per request (ADR 0027): a media item that is
 * gone, a field given to `richText` that is not rich text, a query cut to
 * its limit or sorted another way, a paginated query on a listing route.
 * Settings → System shows them beside the unknown types; in memory, lost on
 * a restart.
 */
export interface PageNotice {
  readonly code: PageNoticeCode;
  /** What it is about: a media id, `<collection>.<field>`, `<template>.<query>`, a template. */
  readonly subject: string;
  /** English and technical, for the log and as a detail. */
  readonly message: string;
  readonly count: number;
  /** The last path where it happened. */
  readonly lastPath: string;
  /** When it last happened, ISO 8601. */
  readonly lastAt: string;
}

export interface PageNoticeLog {
  /**
   * Counts it. `true` the first time its code and subject are seen: the
   * caller logs it then, not on every request (a popular page cannot fill the log).
   */
  record(notice: { code: PageNoticeCode; subject: string; message: string; path: string }): boolean;
  /** Most frequent first. */
  entries(): PageNotice[];
}

/** At most this many are kept; past it, new ones are not added. */
export const MAX_PAGE_NOTICES = 200;

export function createPageNoticeLog(now: () => Date = () => new Date()): PageNoticeLog {
  const seen = new Map<string, PageNotice>();
  return {
    record({ code, subject, message, path }) {
      const key = `${code}\n${subject}`;
      const entry = seen.get(key);
      const lastAt = now().toISOString();
      if (entry !== undefined) {
        seen.set(key, { ...entry, message, count: entry.count + 1, lastPath: path, lastAt });
        return false;
      }
      if (seen.size < MAX_PAGE_NOTICES) {
        seen.set(key, { code, subject, message, count: 1, lastPath: path, lastAt });
      }
      return true;
    },
    entries: () =>
      [...seen.values()].sort(
        (a, b) =>
          b.count - a.count || a.code.localeCompare(b.code) || a.subject.localeCompare(b.subject),
      ),
  };
}
