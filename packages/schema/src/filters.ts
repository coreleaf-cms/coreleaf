// Public listing filters (ADR 0032). The HTTP adapter and templates share
// the same parameter names; invalid fields are discarded as a whole.
import { z } from "zod";
import { collectionToEntrySchema, type Field } from "./collection.ts";

export const FilterParamsSchema = z.record(
  z.string().max(100),
  z.union([z.string().max(2048), z.array(z.string().max(2048)).max(50)]),
);
export type FilterParams = z.infer<typeof FilterParamsSchema>;

export const ListingFilterSchema = /* @__PURE__ */ (() =>
  z.discriminatedUnion("op", [
    z.strictObject({
      field: z.string(),
      op: z.literal("range"),
      min: z.string().optional(),
      max: z.string().optional(),
    }),
    z.strictObject({ field: z.string(), op: z.literal("any"), values: z.array(z.string()) }),
    z.strictObject({ field: z.string(), op: z.literal("boolean"), value: z.boolean() }),
    z.strictObject({
      field: z.string(),
      op: z.literal("bbox"),
      bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    }),
  ]))();
export type ListingFilter = z.infer<typeof ListingFilterSchema>;

/** Stable decimal spelling without rounding or exponent notation. */
function decimal(text: string): string | null {
  if (!/^-?\d+(?:\.\d+)?$/.test(text) || text.length > 100) return null;
  const negative = text.startsWith("-");
  const [whole = "0", fraction = ""] = text.replace(/^-/, "").split(".");
  const result =
    (whole.replace(/^0+(?=\d)/, "") || "0") +
    (fraction.replace(/0+$/, "") ? `.${fraction.replace(/0+$/, "")}` : "");
  return negative && result !== "0" ? `-${result}` : result;
}

export function parseFilters(fields: readonly Field[], input: FilterParams) {
  const params: Record<string, string[]> = {};
  const filters: ListingFilter[] = [];
  const issues: { parameter: string; message: string }[] = [];
  const groups = new Map<string, [string, string[]][]>();
  for (const [key, value] of Object.entries(input)) {
    if (!key.startsWith("filter.")) continue;
    const name = key.split(".")[1] ?? "";
    const group = groups.get(name) ?? [];
    group.push([key, (Array.isArray(value) ? value : [value]).map((v) => v.trim())]);
    groups.set(name, group);
  }
  for (const [name, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const field = fields.find((f) => f.name === name && f.filterable === true);
    const prefix = `filter.${name}`;
    const fail = () =>
      issues.push({ parameter: prefix, message: "Invalid filter or field is not filterable" });
    if (
      field === undefined ||
      group.length > 2 ||
      group.some(
        ([key, values]) =>
          key.length > 100 || values.length > 50 || values.some((value) => value.length > 2048),
      )
    ) {
      fail();
      continue;
    }
    const values = Object.fromEntries(group);
    const keys = group.map(([key]) => key);
    if (field.type === "select" || field.type === "term") {
      const selected = [...new Set(values[prefix] ?? [])].filter((v) => v !== "").sort();
      if (
        keys.some((key) => key !== prefix) ||
        selected.some((v) =>
          field.type === "select"
            ? !field.options.some((o) => o.value === v)
            : !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v),
        )
      ) {
        fail();
        continue;
      }
      if (selected.length > 0) {
        filters.push({ field: name, op: "any", values: selected });
        params[prefix] = selected;
      }
    } else if (field.type === "boolean") {
      const raw = values[prefix] ?? [];
      if (
        keys.some((key) => key !== prefix) ||
        raw.length !== 1 ||
        !["", "true", "false"].includes(raw[0] ?? "")
      ) {
        fail();
        continue;
      }
      if (raw[0] !== "") {
        filters.push({ field: name, op: "boolean", value: raw[0] === "true" });
        params[prefix] = [raw[0] ?? ""];
      }
    } else if (field.type === "location") {
      const raw = values[`${prefix}.bbox`] ?? [];
      if (keys.some((key) => key !== `${prefix}.bbox`) || raw.length !== 1) {
        fail();
        continue;
      }
      if (raw[0] === "") continue;
      const chunks = (raw[0] ?? "").split(",").map((s) => s.trim());
      const bounds = chunks.map(Number);
      const [south, west, north, east] = bounds;
      if (
        chunks.length !== 4 ||
        chunks.some((v) => decimal(v) === null) ||
        south === undefined ||
        west === undefined ||
        north === undefined ||
        east === undefined ||
        !bounds.every(Number.isFinite) ||
        south < -90 ||
        north > 90 ||
        south > north ||
        west < -180 ||
        east > 180 ||
        west > east
      ) {
        fail();
        continue;
      }
      filters.push({ field: name, op: "bbox", bounds: [south, west, north, east] });
      params[`${prefix}.bbox`] = [[south, west, north, east].join(",")];
    } else if (field.type === "number" || field.type === "date") {
      let invalid = keys.some((key) => key !== `${prefix}.min` && key !== `${prefix}.max`);
      const normalized: { min?: string; max?: string } = {};
      for (const edge of ["min", "max"] as const) {
        const raw = values[`${prefix}.${edge}`];
        if (raw === undefined) continue;
        if (raw.length !== 1) {
          invalid = true;
          continue;
        }
        const text = raw[0] ?? "";
        if (text === "") continue;
        const value = field.type === "number" ? decimal(text) : text;
        const candidate =
          field.type === "number" && !(field.decimals !== undefined && field.decimals > 0)
            ? Number(value)
            : value;
        const schema = collectionToEntrySchema(
          { slug: "filters", labels: { singular: "Filter", plural: "Filters" }, fields: [field] },
          { mode: "draft" },
        );
        if (value === null || !schema.safeParse({ [name]: candidate }).success) {
          invalid = true;
          continue;
        }
        normalized[edge] =
          field.type === "date" && field.mode === "datetime"
            ? new Date(value).toISOString()
            : value;
      }
      if (normalized.min !== undefined && normalized.max !== undefined) {
        if (
          field.type === "date"
            ? normalized.min > normalized.max
            : compareDecimal(normalized.min, normalized.max) > 0
        )
          invalid = true;
      }
      if (invalid) {
        fail();
        continue;
      }
      if (Object.keys(normalized).length > 0) {
        filters.push({ field: name, op: "range", ...normalized });
        for (const edge of ["min", "max"] as const)
          if (normalized[edge] !== undefined) params[`${prefix}.${edge}`] = [normalized[edge]];
      }
    } else fail();
  }
  return { params, filters, issues };
}

function compareDecimal(a: string, b: string): number {
  const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const units = (text: string) => {
    const negative = text.startsWith("-");
    const [whole = "0", fraction = ""] = text.replace(/^-/, "").split(".");
    return BigInt(whole + fraction.padEnd(scale, "0")) * (negative ? -1n : 1n);
  };
  const x = units(a),
    y = units(b);
  return x === y ? 0 : x < y ? -1 : 1;
}
