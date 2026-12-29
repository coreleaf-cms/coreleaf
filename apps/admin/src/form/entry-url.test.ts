import { describe, expect, it } from "vitest";
import { plannedPath, withSlug } from "./entry-url.ts";

const date = new Date("2026-12-05T23:30:00Z");

describe("entry URLs", () => {
  it("fills a pattern like the server, dates in UTC", () => {
    const entry = { id: "0192", slug: "pan-de-muerto", date, parentPath: null };
    expect(plannedPath("/:slug", entry)).toBe("/pan-de-muerto");
    expect(plannedPath("/news/:year/:month/:day/:slug", entry)).toBe(
      "/news/2026/12/05/pan-de-muerto",
    );
    expect(plannedPath("/events/:id", entry)).toBe("/events/0192");
  });

  it("puts a page under its parent", () => {
    const page = { id: "1", slug: "team", date, parentPath: "/about" };
    expect(plannedPath("/:path", page)).toBe("/about/team");
    expect(plannedPath("/:path", { ...page, parentPath: null })).toBe("/team");
  });

  it("changes the last segment when it is the slug", () => {
    expect(withSlug("/blog/hello", "hello", "hola")).toBe("/blog/hola");
    expect(withSlug("/events/0192", "hello", "hola")).toBe("/events/0192");
  });
});
