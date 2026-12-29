import { describe, expect, it } from "vitest";
import { FieldNameSchema } from "./collection.ts";
import { fromSnakeCase, MAX_COLUMN_NAME_LENGTH, MAX_SLUG_LENGTH, toSnakeCase } from "./naming.ts";

describe("toSnakeCase", () => {
  it.each([
    ["title", "title"],
    ["variantPrice", "variant_price"],
    ["seoTitle2", "seo_title2"],
    ["aBC", "a_b_c"],
  ])("%s → %s", (input, expected) => {
    expect(toSnakeCase(input)).toBe(expected);
  });

  it("keeps every generated identifier within Postgres's 63 bytes", () => {
    const table = `cms_c_${"a".repeat(MAX_SLUG_LENGTH)}__${"b".repeat(MAX_COLUMN_NAME_LENGTH)}`;
    const column = `${"a".repeat(MAX_COLUMN_NAME_LENGTH)}__${"b".repeat(MAX_COLUMN_NAME_LENGTH)}`;
    expect(table.length).toBeLessThanOrEqual(63);
    expect(column.length).toBeLessThanOrEqual(63);
  });
});

describe("fromSnakeCase", () => {
  /** Field names as the schema accepts them, from a fixed seed: the same run after run. */
  function fieldNames(count: number): string[] {
    const first = "abcdefghijklmnopqrstuvwxyz";
    const rest = `${first}ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`;
    let seed = 20261221;
    const next = (bound: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % bound;
    };
    const names = ["title", "variantPrice", "seoTitle2", "aBC", "a", "x9Y", "zZ"];
    while (names.length < count) {
      let name = first[next(first.length)] ?? "a";
      const length = next(20);
      for (let i = 0; i < length; i++) name += rest[next(rest.length)] ?? "a";
      names.push(name);
    }
    return names;
  }

  it("turns back every name the field schema accepts: one-to-one both ways", () => {
    let checked = 0;
    for (const name of fieldNames(5000)) {
      if (!FieldNameSchema.safeParse(name).success) continue;
      const snake = toSnakeCase(name);
      expect(snake).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(fromSnakeCase(snake)).toBe(name);
      checked++;
    }
    expect(checked).toBeGreaterThan(4000);
  });
});
