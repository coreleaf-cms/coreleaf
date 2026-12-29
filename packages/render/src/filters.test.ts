import type { PublicField } from "@coreleaf/schema";
import { h } from "preact";
import { render } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { Filters } from "./filters.ts";

describe("Filters", () => {
  const fields: PublicField[] = [
    { name: "title", label: "Title", type: "text" },
    { name: "price", label: "Price", type: "number", filterable: true },
    {
      name: "kind",
      label: "Kind",
      type: "select",
      multiple: false,
      options: [
        { value: "a", label: "Type A" },
        { value: "b", label: "Type B" },
      ],
      filterable: true,
    },
    { name: "stock", label: "In stock", type: "boolean", filterable: true },
    { name: "date", label: "Date", type: "date", mode: "date", filterable: true },
    {
      name: "region",
      label: "Region",
      type: "term",
      taxonomy: "regions",
      multiple: false,
      filterable: true,
    },
    { name: "place", label: "Place", type: "location", filterable: true },
  ];
  it("renders native controls, repeated option names and selected values without scripts or styles", () => {
    const out = render(
      h(Filters, {
        fields,
        action: "/catalog",
        values: {
          "filter.price.min": "10",
          "filter.kind": ["a", "b"],
          "filter.stock": "false",
          "filter.region": "north",
        },
        terms: { region: [{ slug: "north", name: "North" }] },
      }),
    );
    expect(out).toContain('method="get"');
    expect(out).toContain('action="/catalog"');
    expect(out).toContain('name="filter.price.min"');
    expect(out).toContain('name="filter.price.max"');
    expect(out).toContain('name="filter.place.bbox"');
    expect(out.match(/name="filter.kind"/g)).toHaveLength(2);
    expect(out).toContain('value="north" checked');
    expect(out).not.toContain("filter.title");
    for (const forbidden of ["<script", " style=", "<style", 'name="page"'])
      expect(out).not.toContain(forbidden);
    expect(out).toContain('href="/catalog"');
  });
  it("keeps selected terms that are outside the available page of choices", () => {
    const field = fields.find((field) => field.type === "term");
    if (field === undefined) throw new Error("Missing term field");
    const out = render(
      h(Filters, {
        fields: [field],
        action: "/catalog",
        values: { "filter.region": "east" },
        terms: { region: [{ slug: "north", name: "North" }] },
      }),
    );
    expect(out).toContain('value="east" checked');
  });
  it("escapes labels, values and actions", () => {
    const out = render(
      h(Filters, {
        fields: [
          { name: "x", label: '<img src=x onerror="bad">', type: "number", filterable: true },
        ],
        action: '/catalog?q="><script>',
        values: { "filter.x.min": '"><script>alert(1)</script>' },
      }),
    );
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script");
  });
  it("renders nothing without filterable fields", () => {
    expect(render(h(Filters, { fields: [fields[0] as PublicField], action: "/" }))).toBe("");
  });
});
