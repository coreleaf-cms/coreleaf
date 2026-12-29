import { describe, expect, it } from "vitest";
import { DatabaseConfigSchema, parseDatabaseUrl } from "./config.ts";

describe("parseDatabaseUrl", () => {
  it("parses SQLite file paths and the in-memory database", () => {
    expect(parseDatabaseUrl("sqlite:data/cms.db")).toEqual({
      dialect: "sqlite",
      file: "data/cms.db",
    });
    expect(parseDatabaseUrl("sqlite::memory:")).toEqual({ dialect: "sqlite", file: ":memory:" });
  });

  it("parses Postgres URLs with either scheme", () => {
    for (const url of ["postgres://u:p@localhost:5432/cms", "postgresql://localhost/cms"]) {
      expect(parseDatabaseUrl(url)).toEqual({ dialect: "postgres", url });
    }
  });

  it("rejects unsupported URLs", () => {
    expect(() => parseDatabaseUrl("mysql://localhost/cms")).toThrow(/Unsupported database URL/);
    expect(() => parseDatabaseUrl("sqlite:")).toThrow();
  });
});

describe("DatabaseConfigSchema", () => {
  it("rejects unknown keys and non-Postgres URLs", () => {
    expect(
      DatabaseConfigSchema.safeParse({ dialect: "sqlite", file: "a.db", extra: 1 }).success,
    ).toBe(false);
    expect(
      DatabaseConfigSchema.safeParse({ dialect: "postgres", url: "http://localhost" }).success,
    ).toBe(false);
  });
});
