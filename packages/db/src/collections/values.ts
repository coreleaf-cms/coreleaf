import type { Database } from "../database.ts";
import type { ColumnType } from "./types.ts";

/**
 * Conversions between API values and database values (ADR 0003, ADR 0006).
 * Only `@coreleaf/db` sees database values.
 */

type Dialect = Database["dialect"];

/** Scales a decimal string to an integer number of units: `"199.9"`, 2 → `19990n`. */
export function scaleDecimal(value: string, decimals: number): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (match === null) throw new Error(`Invalid decimal: "${value}"`);
  const [, sign = "", whole = "0", fraction = ""] = match;
  if (fraction.length > decimals) {
    throw new Error(`Decimal "${value}" has more than ${decimals} decimal places`);
  }
  const units =
    BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  return sign === "-" ? -units : units;
}

/** Formats an integer number of units as a decimal string: `19990n`, 2 → `"199.90"`. */
export function unscaleDecimal(units: bigint, decimals: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals);
  return `${negative ? "-" : ""}${whole}${decimals > 0 ? `.${fraction}` : ""}`;
}

/** An API value as the database stores it. `null` and `undefined` become `null`. */
export function toDatabaseValue(dialect: Dialect, type: ColumnType, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (type.kind) {
    case "decimal": {
      const text = typeof value === "number" ? value.toFixed(type.decimals) : String(value);
      return dialect === "sqlite" ? scaleDecimal(text, type.decimals) : text;
    }
    case "boolean":
      return dialect === "sqlite" ? (value === true ? 1 : 0) : value === true;
    case "timestamp": {
      const date = new Date(String(value));
      if (Number.isNaN(date.getTime())) throw new Error(`Invalid date-time: "${String(value)}"`);
      return dialect === "sqlite" ? date.getTime() : date.toISOString();
    }
    case "json":
      return JSON.stringify(value);
    default:
      return value;
  }
}

/** A database value as the API sees it. */
export function fromDatabaseValue(dialect: Dialect, type: ColumnType, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (type.kind) {
    case "decimal":
      if (dialect === "sqlite") {
        return unscaleDecimal(BigInt(value as number | bigint), type.decimals);
      }
      return unscaleDecimal(scaleDecimal(String(value), type.decimals), type.decimals);
    case "integer":
    case "float":
      return Number(value);
    case "boolean":
      return dialect === "sqlite" ? value === 1 || value === 1n : value === true;
    case "timestamp":
      return new Date(
        dialect === "sqlite" ? Number(value) : (value as string | Date),
      ).toISOString();
    case "date":
      return value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
    case "json":
      // The Postgres driver already parses jsonb, so a string there is a JSON string value.
      return dialect === "sqlite" && typeof value === "string" ? JSON.parse(value) : value;
    default:
      return value;
  }
}
