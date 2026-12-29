// Reads theme.json with Node.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Label = { label: string; translations?: Record<string, string> };

const manifest = JSON.parse(readFileSync(new URL("../theme.json", import.meta.url), "utf8")) as {
  tokens: Record<"colors" | "spacing" | "typography", Record<string, unknown>> & {
    colors: Record<string, string>;
  };
  tokenLabels: Record<string, Record<string, Label>>;
  fonts: Record<string, Label>;
  menuLocations: Record<string, Label>;
  namedTemplates: Record<string, Record<string, Label>>;
};

/** WCAG 2.x relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe("the default tokens", () => {
  const colors = manifest.tokens.colors;
  const color = (name: string) => {
    const value = colors[name];
    if (value === undefined || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`No hex ${name}`);
    return value;
  };

  it.each([
    // Body text, links, buttons and secondary text: 4.5:1 (WCAG 1.4.3).
    ["text", "background", 4.5],
    ["text", "surface", 4.5],
    ["primary", "background", 4.5],
    ["on-primary", "primary", 4.5],
    ["muted", "background", 4.5],
    ["muted", "surface", 4.5],
    // The focus ring against what it surrounds: 3:1 (WCAG 1.4.11).
    ["focus", "background", 3],
    ["focus", "surface", 3],
  ])("%s on %s reaches %s:1", (foreground, background, minimum) => {
    expect(contrast(color(foreground), color(background))).toBeGreaterThanOrEqual(minimum);
  });
});

describe("the admin's labels", () => {
  it("every token has one", () => {
    for (const group of ["colors", "spacing", "typography"] as const) {
      expect(Object.keys(manifest.tokenLabels[group] ?? {}).sort(), group).toEqual(
        Object.keys(manifest.tokens[group]).sort(),
      );
    }
  });

  it("every label is in Spanish too", () => {
    const labels: [string, Label][] = [
      ...Object.entries(manifest.tokenLabels).flatMap(([group, labels]) =>
        Object.entries(labels).map(([name, label]): [string, Label] => [`${group}.${name}`, label]),
      ),
      ...Object.entries(manifest.fonts),
      ...Object.entries(manifest.menuLocations),
      ...Object.entries(manifest.namedTemplates).flatMap(([collection, templates]) =>
        Object.entries(templates).map(([name, label]): [string, Label] => [
          `${collection}/${name}`,
          label,
        ]),
      ),
    ];
    expect(labels.filter(([, label]) => !label.translations?.["es"]).map(([name]) => name)).toEqual(
      [],
    );
    expect(manifest.namedTemplates["pages"]?.["full-width"]).toEqual({
      label: "Full width",
      translations: { es: "Ancho completo" },
    });
  });
});
