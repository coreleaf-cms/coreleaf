import type { ThemeFont } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { tokensStylesheet } from "./tokens-css.ts";

const fonts: Record<string, ThemeFont> = {
  inter: {
    kind: "self-hosted",
    label: "Inter",
    translations: {},
    family: "Inter",
    faces: [
      { path: "./fonts/inter-400.woff2", weight: 400, style: "normal" },
      { path: "./fonts/inter-400i.woff", weight: 400, style: "italic" },
    ],
    fallback: ["system-ui", "Segoe UI", "sans-serif"],
  },
  mono: {
    kind: "system",
    label: "Mono",
    translations: {},
    stack: ["ui-monospace", "SF Mono", "monospace"],
  },
};
const assetUrl = (path: string) => `/assets/theme/aurora/abc123/${path.slice(2)}`;

describe("tokensStylesheet", () => {
  it("writes the faces and the custom properties, sorted", () => {
    const css = tokensStylesheet({
      tokens: {
        colors: { surface: "oklch(98% 0.01 250)", primary: "#3b82f6" },
        spacing: { md: "16px" },
        typography: { body: { font: "inter", weight: 400 }, code: { font: "mono" } },
      },
      fonts,
      assetUrl,
    });
    expect(css).toBe(
      [
        '@font-face{font-family:"Inter";src:url("/assets/theme/aurora/abc123/fonts/inter-400.woff2") format("woff2");font-weight:400;font-style:normal;font-display:swap}',
        '@font-face{font-family:"Inter";src:url("/assets/theme/aurora/abc123/fonts/inter-400i.woff") format("woff");font-weight:400;font-style:italic;font-display:swap}',
        ':root{--color-primary:#3b82f6;--color-surface:oklch(98% 0.01 250);--space-md:16px;--font-body:"Inter",system-ui,"Segoe UI",sans-serif;--font-body-weight:400;--font-code:ui-monospace,"SF Mono",monospace}',
        // A public form's honeypot, off screen without an inline style (ADR 0040).
        ".cms-honeypot{position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden}",
        "",
      ].join("\n"),
    );
  });

  it.each([
    ["a color", { colors: { primary: "red;}body{display:none" } }],
    ["a url", { colors: { primary: "url(https://tracker.example/x)" } }],
    ["a comment", { spacing: { md: "1px/*" } }],
    ["a closing style tag", { spacing: { md: "</style>" } }],
    ["an escape", { colors: { primary: "\\23 fff" } }],
    ["a token name", { colors: { "a;b": "#fff" } }],
    ["an unknown font", { typography: { body: { font: "remote" } } }],
  ])("throws on an injection in %s", (_label, tokens) => {
    expect(() => tokensStylesheet({ tokens, fonts, assetUrl })).toThrow();
  });

  it("refuses a remote font, a family that breaks out, and a URL it did not build", () => {
    const remote = {
      kind: "self-hosted",
      label: "X",
      family: "Inter",
      faces: [{ path: "https://fonts.gstatic.com/inter.woff2", weight: 400, style: "normal" }],
      fallback: [],
    } as unknown as ThemeFont;
    expect(() => tokensStylesheet({ tokens: {}, fonts: { remote }, assetUrl })).toThrow();
    const family = { ...fonts["inter"], family: 'Inter";}' } as ThemeFont;
    expect(() => tokensStylesheet({ tokens: {}, fonts: { family }, assetUrl })).toThrow();
    for (const url of ['/assets/x.woff2")', "https://cdn.example/x.woff2", "/assets/x y.woff2"]) {
      expect(() => tokensStylesheet({ tokens: {}, fonts, assetUrl: () => url }), url).toThrow();
    }
  });
});
