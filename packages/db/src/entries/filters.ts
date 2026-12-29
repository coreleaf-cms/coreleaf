// Filters reach storage only after validation against the collection.
import type { ListingFilter } from "@coreleaf/schema";
import { quote } from "../collections/ddl.ts";
import type { TableSet } from "../collections/types.ts";
import { toDatabaseValue } from "../collections/values.ts";
import type { Database } from "../database.ts";

export function fieldFilterConditions(
  set: TableSet,
  filters: readonly ListingFilter[],
  dialect: Database["dialect"],
) {
  const where: string[] = [],
    params: unknown[] = [];
  for (const filter of filters) {
    const table =
      set.tables.find((table) =>
        table.columns.some(
          (column) => column.field[0] === filter.field && column.field.length === 1,
        ),
      ) ??
      set.tables.find((table) =>
        table.columns.some(
          (column) => column.field[0] === filter.field && column.field[1] === "lat",
        ),
      );
    if (table === undefined || table.role === "child") throw new Error("Unknown filter field");
    const column = table.columns.find((column) => column.field[0] === filter.field);
    if (column === undefined) throw new Error("Unknown filter column");
    const conditions: string[] = [];
    const bind = (name: string, operator: string, value: unknown) => {
      const description = table.columns.find((column) => column.name === name);
      if (description === undefined) throw new Error("Unknown filter column");
      conditions.push(`${quote(name)} ${operator} ?`);
      params.push(
        toDatabaseValue(
          dialect,
          description.type,
          description.type.kind === "integer" || description.type.kind === "float"
            ? Number(value)
            : value,
        ),
      );
    };
    if (filter.op === "range") {
      if (filter.min !== undefined) bind(column.name, ">=", filter.min);
      if (filter.max !== undefined) bind(column.name, "<=", filter.max);
    } else if (filter.op === "boolean") bind(column.name, "=", filter.value);
    else if (filter.op === "any") {
      conditions.push(
        filter.values.length === 0
          ? "1 = 0"
          : `${quote(column.name)} IN (${filter.values.map(() => "?").join(", ")})`,
      );
      params.push(...filter.values);
    } else {
      const lat = table.columns.find(
        (column) => column.field[0] === filter.field && column.field[1] === "lat",
      );
      const lng = table.columns.find(
        (column) => column.field[0] === filter.field && column.field[1] === "lng",
      );
      if (lat === undefined || lng === undefined) throw new Error("Invalid area filter");
      const [south, west, north, east] = filter.bounds;
      bind(lat.name, ">=", south);
      bind(lat.name, "<=", north);
      bind(lng.name, ">=", west);
      bind(lng.name, "<=", east);
    }
    where.push(
      `id IN (SELECT entry_id FROM ${quote(table.name)} WHERE ${conditions.join(" AND ")})`,
    );
  }
  return { where, params };
}
