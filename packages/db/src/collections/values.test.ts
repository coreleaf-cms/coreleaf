import { describe, expect, it } from "vitest";
import type { ColumnType } from "./types.ts";
import { fromDatabaseValue, scaleDecimal, toDatabaseValue, unscaleDecimal } from "./values.ts";

describe("decimal scaling", () => {
  it.each([
    ["199.9", 2, 19990n],
    ["199.90", 2, 19990n],
    ["-0.05", 2, -5n],
    ["7", 0, 7n],
    ["999999999999.999999", 6, 999999999999999999n],
  ])("scales %s with %i decimals", (value, decimals, units) => {
    expect(scaleDecimal(value, decimals)).toBe(units);
  });

  it.each([
    [19990n, 2, "199.90"],
    [-5n, 2, "-0.05"],
    [7n, 0, "7"],
    [5n, 3, "0.005"],
  ])("formats %s with %i decimals", (units, decimals, value) => {
    expect(unscaleDecimal(units, decimals)).toBe(value);
  });

  it("refuses more decimal places than the field allows", () => {
    expect(() => scaleDecimal("1.234", 2)).toThrow(/more than 2/);
    expect(() => scaleDecimal("abc", 2)).toThrow(/Invalid decimal/);
  });
});

describe.each(["sqlite", "postgres"] as const)("values on %s", (dialect) => {
  const roundTrips: [Parameters<typeof toDatabaseValue>[1], unknown][] = [
    [{ kind: "decimal", decimals: 2 }, "199.90"],
    [{ kind: "boolean" }, true],
    [{ kind: "boolean" }, false],
    [{ kind: "timestamp" }, "2026-12-04T10:00:00.000Z"],
    [{ kind: "date" }, "2026-12-04"],
    [{ kind: "json" }, { type: "doc", content: [] }],
    [{ kind: "integer" }, 42],
    [{ kind: "float" }, 0.5],
    [{ kind: "text" }, "hello"],
  ];

  /** The Postgres driver parses jsonb on read; SQLite returns the stored text. */
  const driverRead = (type: ColumnType, stored: unknown) =>
    dialect === "postgres" && type.kind === "json" ? JSON.parse(String(stored)) : stored;

  it.each(roundTrips)("round-trips %o", (type, value) => {
    const stored = toDatabaseValue(dialect, type, value);
    expect(fromDatabaseValue(dialect, type, driverRead(type, stored))).toEqual(value);
  });

  it("reads a JSON string value as a string", () => {
    const stored = toDatabaseValue(dialect, { kind: "json" }, "en");
    expect(fromDatabaseValue(dialect, { kind: "json" }, driverRead({ kind: "json" }, stored))).toBe(
      "en",
    );
  });

  it("keeps null as null", () => {
    expect(toDatabaseValue(dialect, { kind: "text" }, undefined)).toBeNull();
    expect(fromDatabaseValue(dialect, { kind: "decimal", decimals: 2 }, null)).toBeNull();
  });
});

describe("dialect-specific storage", () => {
  it("scales decimals on SQLite and keeps strings on Postgres", () => {
    expect(toDatabaseValue("sqlite", { kind: "decimal", decimals: 2 }, "1.5")).toBe(150n);
    expect(toDatabaseValue("postgres", { kind: "decimal", decimals: 2 }, "1.5")).toBe("1.5");
    expect(fromDatabaseValue("postgres", { kind: "decimal", decimals: 2 }, "1.5")).toBe("1.50");
  });

  it("stores timestamps as milliseconds on SQLite", () => {
    expect(toDatabaseValue("sqlite", { kind: "timestamp" }, "1970-01-01T00:00:01Z")).toBe(1000);
  });
});
