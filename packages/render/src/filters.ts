// Plain HTML listing filters (ADR 0032): no styles, scripts or service access.
import type { FilterParams, PublicField } from "@coreleaf/schema";
import { type ComponentChild, h } from "preact";

export interface FiltersProps {
  fields: readonly PublicField[];
  values?: FilterParams;
  action: string;
  terms?: Readonly<Record<string, readonly { slug: string; name: string }[]>>;
  labels?: {
    min: string;
    max: string;
    any: string;
    yes: string;
    no: string;
    apply: string;
    reset: string;
    bounds: string;
  };
}

export function Filters({
  fields,
  values = {},
  action,
  terms = {},
  labels = {
    min: "Minimum",
    max: "Maximum",
    any: "Any",
    yes: "Yes",
    no: "No",
    apply: "Apply filters",
    reset: "Clear filters",
    bounds: "South, west, north, east",
  },
}: FiltersProps): ComponentChild {
  const shown = fields.filter((field) => field.filterable === true);
  if (shown.length === 0) return null;
  const active = (name: string): string[] => {
    const raw = values[name];
    return raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  };
  return h(
    "form",
    { method: "get", action },
    shown.map((field) => {
      const name = `filter.${field.name}`;
      let control: ComponentChild = null;
      if (field.type === "number" || field.type === "date") {
        control = (["min", "max"] as const).map((edge) =>
          h(
            "label",
            { key: edge },
            labels[edge],
            h("input", {
              name: `${name}.${edge}`,
              type: field.type === "number" ? "number" : field.mode === "date" ? "date" : "text",
              step: field.type === "number" ? "any" : undefined,
              placeholder:
                field.type === "date" && field.mode === "datetime"
                  ? "YYYY-MM-DDTHH:mm:ssZ"
                  : undefined,
              value: active(`${name}.${edge}`)[0] ?? "",
            }),
          ),
        );
      } else if (field.type === "boolean") {
        control = h(
          "label",
          null,
          field.label,
          h(
            "select",
            { name, value: active(name)[0] ?? "" },
            h("option", { value: "" }, labels.any),
            h("option", { value: "true" }, labels.yes),
            h("option", { value: "false" }, labels.no),
          ),
        );
      } else if (field.type === "select" || field.type === "term") {
        const choices =
          field.type === "select"
            ? [...field.options]
            : (terms[field.name] ?? []).map((term) => ({ value: term.slug, label: term.name }));
        // Retain selected terms beyond the first page of available choices.
        if (field.type === "term")
          for (const value of active(name))
            if (!choices.some((choice) => choice.value === value))
              choices.push({ value, label: value });
        control =
          choices.length === 0 && field.type === "term"
            ? h("label", null, field.label, h("input", { name, value: active(name)[0] ?? "" }))
            : choices.map((option) =>
                h(
                  "label",
                  { key: option.value },
                  h("input", {
                    type: "checkbox",
                    name,
                    value: option.value,
                    checked: active(name).includes(option.value),
                  }),
                  option.label,
                ),
              );
      } else if (field.type === "location") {
        control = h(
          "label",
          null,
          labels.bounds,
          h("input", {
            name: `${name}.bbox`,
            value: active(`${name}.bbox`)[0] ?? "",
            placeholder: "south,west,north,east",
          }),
        );
      }
      return control === null
        ? null
        : h("fieldset", { key: field.name }, h("legend", null, field.label), control);
    }),
    h("button", { type: "submit" }, labels.apply),
    h("a", { href: action }, labels.reset),
  );
}
