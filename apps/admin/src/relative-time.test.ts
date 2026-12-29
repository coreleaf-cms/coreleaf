import { describe, expect, it } from "vitest";
import { relativeTime } from "./relative-time.ts";

const NOW = new Date("2026-12-21T12:00:00.000Z");
const before = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

describe("relativeTime", () => {
  it("says how long ago, in the largest whole unit", () => {
    expect(relativeTime("en", before(10), NOW)).toBe("now");
    expect(relativeTime("en", before(5 * 60), NOW)).toBe("5 minutes ago");
    expect(relativeTime("en", before(3 * 3600 + 59), NOW)).toBe("3 hours ago");
    expect(relativeTime("en", before(24 * 3600), NOW)).toBe("yesterday");
    expect(relativeTime("en", before(10 * 24 * 3600), NOW)).toBe("last week");
    expect(relativeTime("en", before(400 * 24 * 3600), NOW)).toBe("last year");
  });

  it("speaks the admin's language", () => {
    expect(relativeTime("es", before(2 * 24 * 3600), NOW)).toBe("anteayer");
    expect(relativeTime("es", before(5 * 60), NOW)).toBe("hace 5 minutos");
  });
});
