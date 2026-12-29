import { describe, expect, it } from "vitest";
import { createPageNoticeLog, MAX_PAGE_NOTICES } from "./page-notices.ts";

describe("createPageNoticeLog", () => {
  it("counts each code and subject with its last path, message and time, and says which is new", () => {
    let at = Date.parse("2026-12-22T10:00:00.000Z");
    const log = createPageNoticeLog(() => new Date(at));
    const gone = { code: "media_missing", subject: "m1", message: "Gone" } as const;
    expect(log.record({ ...gone, path: "/a" })).toBe(true);
    at += 60_000;
    expect(log.record({ ...gone, path: "/b" })).toBe(false);
    expect(
      log.record({ code: "not_rich_text", subject: "posts.title", message: "Text", path: "/a" }),
    ).toBe(true);
    expect(log.entries()).toEqual([
      { ...gone, count: 2, lastPath: "/b", lastAt: "2026-12-22T10:01:00.000Z" },
      {
        code: "not_rich_text",
        subject: "posts.title",
        message: "Text",
        count: 1,
        lastPath: "/a",
        lastAt: "2026-12-22T10:01:00.000Z",
      },
    ]);
  });

  it("keeps at most a fixed number, still counting those it has", () => {
    const log = createPageNoticeLog();
    for (let i = 0; i <= MAX_PAGE_NOTICES; i += 1) {
      log.record({ code: "media_missing", subject: `m${i}`, message: "", path: "/" });
    }
    log.record({ code: "media_missing", subject: "m0", message: "", path: "/x" });
    expect(log.entries()).toHaveLength(MAX_PAGE_NOTICES);
    expect(log.entries()[0]).toMatchObject({ subject: "m0", count: 2 });
  });
});
